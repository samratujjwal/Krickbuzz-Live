import { config } from "../config.js";
import { getRedis } from "../redis.js";

export const LEADER_KEY = "krikbuzz:leader";

export function pausedKey(matchId = "demo") {
  return `krikbuzz:paused:${matchId}`;
}

const RENEW_SCRIPT =
  'if redis.call("GET", KEYS[1]) == ARGV[1] then return redis.call("PEXPIRE", KEYS[1], ARGV[2]) else return 0 end';
const RELEASE_SCRIPT =
  'if redis.call("GET", KEYS[1]) == ARGV[1] then return redis.call("DEL", KEYS[1]) else return 0 end';

export function createMemoryLeaderStore(options = {}) {
  const now = options.now || Date.now;
  const entries = new Map();
  let available = true;

  function checkAvailable() {
    if (!available) throw new Error("Leader store unavailable");
  }

  function liveEntry(key) {
    const entry = entries.get(key);
    if (!entry) return null;
    if (entry.expiresAt !== null && entry.expiresAt <= now()) {
      entries.delete(key);
      return null;
    }
    return entry;
  }

  return {
    async acquire(key, value, ttlMs) {
      checkAvailable();
      if (liveEntry(key)) return false;
      entries.set(key, { value, expiresAt: now() + ttlMs });
      return true;
    },
    async renew(key, value, ttlMs) {
      checkAvailable();
      const entry = liveEntry(key);
      if (!entry || entry.value !== value) return false;
      entry.expiresAt = now() + ttlMs;
      return true;
    },
    async release(key, value) {
      checkAvailable();
      const entry = liveEntry(key);
      if (!entry || entry.value !== value) return false;
      entries.delete(key);
      return true;
    },
    async get(key) {
      checkAvailable();
      const entry = liveEntry(key);
      return entry ? entry.value : null;
    },
    async set(key, value) {
      checkAvailable();
      entries.set(key, { value, expiresAt: null });
      return true;
    },
    async del(key) {
      checkAvailable();
      return entries.delete(key);
    },
    setAvailable(value) {
      available = Boolean(value);
    },
    isAvailable() {
      return available;
    }
  };
}

export function createRedisLeaderStore(options = {}) {
  const getClients = options.getClients || getRedis;

  function command() {
    let clients = null;
    try {
      clients = getClients();
    } catch {
      clients = null;
    }
    const client = clients && clients.command ? clients.command : null;
    if (!client) throw new Error("Redis unavailable");
    return client;
  }

  return {
    async acquire(key, value, ttlMs) {
      const result = await command().set(key, value, "PX", ttlMs, "NX");
      return result === "OK";
    },
    async renew(key, value, ttlMs) {
      const result = await command().eval(RENEW_SCRIPT, 1, key, value, String(ttlMs));
      return Number(result) === 1;
    },
    async release(key, value) {
      const result = await command().eval(RELEASE_SCRIPT, 1, key, value);
      return Number(result) === 1;
    },
    async get(key) {
      const result = await command().get(key);
      return result === undefined ? null : result;
    },
    async set(key, value) {
      const result = await command().set(key, value);
      return result === "OK";
    },
    async del(key) {
      const result = await command().del(key);
      return Number(result) > 0;
    }
  };
}

export function createLeaderElection(options = {}) {
  const store = options.store !== undefined ? options.store : null;
  const instanceId = options.instanceId || config.instanceId;
  const ttlMs = options.ttlMs !== undefined ? options.ttlMs : config.leaderTtlMs;
  const heartbeatMs =
    options.heartbeatMs !== undefined ? options.heartbeatMs : config.leaderHeartbeatMs;
  const key = options.key || LEADER_KEY;
  const now = options.now || Date.now;
  const logger = options.logger || console;
  const onBecomeLeader = options.onBecomeLeader || null;
  const onLoseLeader = options.onLoseLeader || null;
  const releaseTimeoutMs =
    options.releaseTimeoutMs !== undefined ? options.releaseTimeoutMs : 2000;
  const safetyMarginMs =
    options.safetyMarginMs !== undefined
      ? options.safetyMarginMs
      : Math.min(1000, Math.floor(ttlMs / 5));

  if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
    throw new Error("Leader election ttlMs must be a positive number");
  }
  if (!Number.isFinite(heartbeatMs) || heartbeatMs <= 0 || heartbeatMs >= ttlMs) {
    throw new Error("Leader election heartbeatMs must be positive and smaller than ttlMs");
  }

  let started = false;
  let leader = false;
  let timer = null;
  let beliefDeadline = 0;
  let outageLogged = false;
  let cycleInFlight = false;
  let generation = 0;

  function logOutageOnce(message) {
    if (outageLogged) return;
    outageLogged = true;
    logger.warn(message);
  }

  function becomeLeader(attemptStartedAt) {
    beliefDeadline = attemptStartedAt + ttlMs - safetyMarginMs;
    if (leader) return;
    leader = true;
    logger.log(`Simulator leader: ${instanceId}`);
    if (onBecomeLeader) {
      try {
        onBecomeLeader();
      } catch (error) {
        logger.error("onBecomeLeader callback failed", error);
      }
    }
  }

  function loseLeader(reason) {
    if (!leader) return;
    leader = false;
    beliefDeadline = 0;
    logger.warn(`Simulator leadership lost: ${instanceId} (${reason})`);
    if (onLoseLeader) {
      try {
        onLoseLeader(reason);
      } catch (error) {
        logger.error("onLoseLeader callback failed", error);
      }
    }
  }

  async function cycle(gen) {
    if (!started || cycleInFlight) return;
    cycleInFlight = true;
    try {
      if (!store) {
        becomeLeader(now());
        return;
      }
      if (leader) {
        const attemptStartedAt = now();
        let renewed;
        try {
          renewed = await store.renew(key, instanceId, ttlMs);
        } catch {
          if (gen !== generation) return;
          if (now() >= beliefDeadline) {
            loseLeader("lock belief expired during Redis outage");
          } else {
            logOutageOnce(
              "Leader election: Redis unavailable, leader keeps ticking until its lock belief expires"
            );
          }
          return;
        }
        if (gen !== generation) return;
        outageLogged = false;
        if (renewed) {
          beliefDeadline = attemptStartedAt + ttlMs - safetyMarginMs;
          return;
        }
        loseLeader("lock no longer held");
      }
      const attemptStartedAt = now();
      let acquired;
      try {
        acquired = await store.acquire(key, instanceId, ttlMs);
      } catch {
        if (gen !== generation) return;
        logOutageOnce("Leader election: Redis unavailable, staying follower");
        return;
      }
      if (gen !== generation || !started) {
        if (acquired) {
          try {
            await store.release(key, instanceId);
          } catch {
          }
        }
        return;
      }
      outageLogged = false;
      if (acquired) becomeLeader(attemptStartedAt);
    } finally {
      cycleInFlight = false;
    }
  }

  function isLeader() {
    if (!started || !leader) return false;
    if (!store) return true;
    return now() < beliefDeadline;
  }

  return {
    store,
    instanceId,
    key,
    ttlMs,
    heartbeatMs,
    isLeader,
    isStarted() {
      return started;
    },
    async start() {
      if (started) return isLeader();
      started = true;
      generation += 1;
      const gen = generation;
      if (store) {
        timer = setInterval(() => {
          cycle(gen).catch((error) => logger.error("Leader election cycle failed", error));
        }, heartbeatMs);
        if (typeof timer.unref === "function") timer.unref();
      }
      await cycle(gen);
      return isLeader();
    },
    async stop() {
      if (!started && !leader) return false;
      started = false;
      generation += 1;
      if (timer) clearInterval(timer);
      timer = null;
      const wasLeader = leader;
      loseLeader("shutdown");
      if (!store || !wasLeader) return false;
      let timeout;
      try {
        return await Promise.race([
          Promise.resolve()
            .then(() => store.release(key, instanceId))
            .then((released) => Boolean(released)),
          new Promise((resolve) => {
            timeout = setTimeout(() => resolve(false), releaseTimeoutMs);
            if (typeof timeout.unref === "function") timeout.unref();
          })
        ]);
      } catch (error) {
        logger.warn(`Leader lock release failed: ${error && error.message ? error.message : error}`);
        return false;
      } finally {
        clearTimeout(timeout);
      }
    }
  };
}

let singleton = null;

export function initLeaderElection(options = {}) {
  if (singleton) return singleton;
  const store =
    options.store !== undefined
      ? options.store
      : config.redisUrl
        ? createRedisLeaderStore()
        : null;
  singleton = createLeaderElection({ ...options, store });
  return singleton;
}

export function getLeaderElection() {
  return singleton;
}

export function setLeaderElection(election) {
  singleton = election || null;
  return singleton;
}

export async function stopLeaderElection() {
  const election = singleton;
  singleton = null;
  if (!election) return false;
  return election.stop();
}
