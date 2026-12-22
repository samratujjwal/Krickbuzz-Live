import { config } from "../config.js";
import { User } from "../models.js";
import { getRedis } from "../redis.js";

export const LEADERBOARD_CACHE_KEY = "krikbuzz:leaderboard";
export const LEADERBOARD_CACHE_TIMEOUT_MS = 500;

const MAX_CREATED_AT_MS = 9999999999999;
const REBUILD_CHUNK_SIZE = 500;
const READY_POLL_MS = 100;
const READY_WAIT_MS = 10000;

function invertHex(value) {
  return value.replace(/[0-9a-f]/gi, (char) => {
    const digit = parseInt(char, 16);
    return (15 - digit).toString(16);
  });
}

export function leaderboardCacheMember(user) {
  const createdAtMs = user && user.createdAt ? new Date(user.createdAt).getTime() : 0;
  const clamped = Number.isFinite(createdAtMs)
    ? Math.min(Math.max(Math.trunc(createdAtMs), 0), MAX_CREATED_AT_MS)
    : 0;
  const invertedCreatedAt = String(MAX_CREATED_AT_MS - clamped).padStart(13, "0");
  const userId = String(user && user._id ? user._id : "");
  const suffix = /^[0-9a-f]{24}$/i.test(userId) ? invertHex(userId.toLowerCase()) : userId;
  return `${invertedCreatedAt}:${suffix}`;
}

export function parseLeaderboardCacheMember(member) {
  if (typeof member !== "string") return null;
  const separator = member.indexOf(":");
  if (separator !== 13) return null;
  const suffix = member.slice(separator + 1);
  if (!suffix) return null;
  return /^[0-9a-f]{24}$/i.test(suffix) ? invertHex(suffix.toLowerCase()) : suffix;
}

function withTimeout(promise, timeoutMs) {
  let timer;
  const guarded = Promise.resolve(promise);
  guarded.catch(() => {});
  return Promise.race([
    guarded,
    new Promise((resolve, reject) => {
      timer = setTimeout(
        () => reject(new Error(`Leaderboard cache Redis call timed out after ${timeoutMs}ms`)),
        timeoutMs
      );
    })
  ]).finally(() => clearTimeout(timer));
}

export function createLeaderboardCache(options = {}) {
  const key = options.key || LEADERBOARD_CACHE_KEY;
  const getClients = options.getClients || getRedis;
  const logger = options.logger || console;
  const timeoutMs =
    options.timeoutMs !== undefined ? options.timeoutMs : LEADERBOARD_CACHE_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error("Leaderboard cache timeoutMs must be a positive number");
  }
  const instanceId = options.instanceId || config.instanceId;
  let dirty = options.initiallyDirty !== undefined ? Boolean(options.initiallyDirty) : true;
  let outageLogged = false;
  let rebuildInFlight = null;

  function resolveClients() {
    try {
      return getClients() || null;
    } catch {
      return null;
    }
  }

  function commandClient() {
    const clients = resolveClients();
    return clients && clients.command ? clients.command : null;
  }

  function clientUsable(client) {
    if (!client) return false;
    return client.status === undefined || client.status === "ready";
  }

  function logOutageOnce(error) {
    if (outageLogged) return;
    outageLogged = true;
    const message = error && error.message ? error.message : String(error);
    logger.warn(`Leaderboard cache: Redis unavailable, using Mongo leaderboard: ${message}`);
  }

  function call(client, method, ...args) {
    return withTimeout(Promise.resolve().then(() => client[method](...args)), timeoutMs);
  }

  async function rebuildOnce() {
    const client = commandClient();
    if (!clientUsable(client)) {
      if (resolveClients()) dirty = true;
      return false;
    }
    try {
      const users = await User.find().select("totalPoints createdAt").lean();
      const tempKey = `${key}:rebuild:${instanceId}`;
      await call(client, "del", tempKey);
      if (users.length === 0) {
        await call(client, "del", key);
      } else {
        for (let start = 0; start < users.length; start += REBUILD_CHUNK_SIZE) {
          const args = [];
          for (const user of users.slice(start, start + REBUILD_CHUNK_SIZE)) {
            args.push(user.totalPoints || 0, leaderboardCacheMember(user));
          }
          await call(client, "zadd", tempKey, ...args);
        }
        await call(client, "rename", tempKey, key);
      }
      dirty = false;
      outageLogged = false;
      return true;
    } catch (error) {
      dirty = true;
      logOutageOnce(error);
      return false;
    }
  }

  function rebuild() {
    if (!rebuildInFlight) {
      rebuildInFlight = rebuildOnce().finally(() => {
        rebuildInFlight = null;
      });
    }
    return rebuildInFlight;
  }

  async function update(user) {
    if (!user || !user._id) return false;
    const clients = resolveClients();
    if (!clients) return false;
    const client = clients.command ? clients.command : null;
    if (!clientUsable(client)) {
      dirty = true;
      return false;
    }
    if (rebuildInFlight) {
      try {
        await rebuildInFlight;
      } catch {
      }
    }
    try {
      await call(client, "zadd", key, user.totalPoints || 0, leaderboardCacheMember(user));
      outageLogged = false;
      return true;
    } catch (error) {
      dirty = true;
      logOutageOnce(error);
      return false;
    }
  }

  async function readOnce(userId, limit, allowRebuild) {
    const client = commandClient();
    if (!clientUsable(client)) return null;
    if (dirty && allowRebuild) {
      const rebuilt = await rebuild();
      if (!rebuilt) return null;
      return readOnce(userId, limit, false);
    }
    if (dirty) return null;
    const [cardinality, rows] = await Promise.all([
      call(client, "zcard", key),
      call(client, "zrevrange", key, 0, limit - 1, "WITHSCORES")
    ]);
    if (!Array.isArray(rows) || rows.length % 2 !== 0) {
      throw new Error("Leaderboard cache Redis reply malformed");
    }
    const userCount = await User.countDocuments();
    if (Number(cardinality) !== userCount) {
      dirty = true;
      if (!allowRebuild) return null;
      const rebuilt = await rebuild();
      if (!rebuilt) return null;
      return readOnce(userId, limit, false);
    }
    const entries = [];
    for (let index = 0; index < rows.length; index += 2) {
      const member = rows[index];
      const userIdFromMember = parseLeaderboardCacheMember(member);
      const score = Number(rows[index + 1]);
      if (!userIdFromMember || !Number.isFinite(score)) {
        dirty = true;
        if (!allowRebuild) return null;
        const rebuilt = await rebuild();
        if (!rebuilt) return null;
        return readOnce(userId, limit, false);
      }
      entries.push({ member, userId: userIdFromMember, score });
    }
    const hydrated = entries.length
      ? await User.find({ _id: { $in: entries.map((entry) => entry.userId) } })
          .select("name totalPoints previousRank createdAt")
          .lean()
      : [];
    const byId = new Map(hydrated.map((user) => [user._id.toString(), user]));
    const leaderboard = [];
    for (let index = 0; index < entries.length; index += 1) {
      const entry = entries[index];
      const user = byId.get(entry.userId);
      if (
        !user ||
        (user.totalPoints || 0) !== entry.score ||
        leaderboardCacheMember(user) !== entry.member
      ) {
        dirty = true;
        if (!allowRebuild) return null;
        const rebuilt = await rebuild();
        if (!rebuilt) return null;
        return readOnce(userId, limit, false);
      }
      leaderboard.push({
        rank: index + 1,
        userId: entry.userId,
        name: user.name,
        points: user.totalPoints || 0,
        movement: user.previousRank ? user.previousRank - (index + 1) : 0
      });
    }
    let me = null;
    if (userId) {
      const mine = leaderboard.find((entry) => entry.userId === userId.toString());
      if (mine) {
        me = { rank: mine.rank, points: mine.points, movement: mine.movement };
      } else {
        const user = await User.findById(userId)
          .select("totalPoints previousRank createdAt")
          .lean();
        if (user) {
          const member = leaderboardCacheMember(user);
          const [revRank, score] = await Promise.all([
            call(client, "zrevrank", key, member),
            call(client, "zscore", key, member)
          ]);
          if (
            revRank === null ||
            revRank === undefined ||
            score === null ||
            score === undefined ||
            Number(score) !== (user.totalPoints || 0)
          ) {
            dirty = true;
            if (!allowRebuild) return null;
            const rebuilt = await rebuild();
            if (!rebuilt) return null;
            return readOnce(userId, limit, false);
          }
          const rank = Number(revRank) + 1;
          me = {
            rank,
            points: user.totalPoints || 0,
            movement: user.previousRank ? user.previousRank - rank : 0
          };
        }
      }
    }
    outageLogged = false;
    return { leaderboard, me };
  }

  async function read(userId = null, limit = 50) {
    try {
      return await readOnce(userId, limit, true);
    } catch (error) {
      dirty = true;
      logOutageOnce(error);
      return null;
    }
  }

  async function rebuildWhenReady(waitMs = READY_WAIT_MS) {
    if (!resolveClients()) return false;
    const deadline = Date.now() + waitMs;
    for (;;) {
      const client = commandClient();
      if (clientUsable(client)) return rebuild();
      if (!resolveClients() || Date.now() >= deadline) return false;
      await new Promise((resolve) => setTimeout(resolve, READY_POLL_MS));
    }
  }

  return {
    key,
    timeoutMs,
    rebuild,
    rebuildWhenReady,
    update,
    read,
    isDirty() {
      return dirty;
    },
    markDirty() {
      dirty = true;
    }
  };
}

let leaderboardCache = createLeaderboardCache();

export function getLeaderboardCache() {
  return leaderboardCache;
}

export function setLeaderboardCache(cache) {
  leaderboardCache = cache || createLeaderboardCache();
  return leaderboardCache;
}

export function rebuildLeaderboardCache() {
  return leaderboardCache.rebuild();
}

export function rebuildLeaderboardCacheWhenReady() {
  return leaderboardCache.rebuildWhenReady();
}

export function updateLeaderboardCache(user) {
  return leaderboardCache.update(user);
}

export function cachedLeaderboard(userId = null, limit = 50) {
  return leaderboardCache.read(userId, limit);
}
