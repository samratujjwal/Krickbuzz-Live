import { getRedis } from "../redis.js";
import { publishMessage } from "../realtime/hub.js";

export const REACTION_KINDS = ["clap", "fire", "shock", "heart"];
export const REACTION_KEY_PREFIX = "krikbuzz:reactions";
export const REACTION_BROADCAST_INTERVAL_MS = 1000;
export const REACTION_REDIS_TIMEOUT_MS = 500;
export const REACTION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const MEMORY_SWEEP_THRESHOLD = 10000;

const INCREMENT_SCRIPT = [
  "redis.call('HINCRBY', KEYS[1], ARGV[1], 1)",
  "redis.call('PEXPIRE', KEYS[1], ARGV[2])",
  "local counts = {}",
  "for index, field in ipairs({'clap', 'fire', 'shock', 'heart'}) do",
  "  counts[index] = tonumber(redis.call('HGET', KEYS[1], field) or '0')",
  "end",
  "return counts"
].join("\n");

export function emptyReactionCounts() {
  return { clap: 0, fire: 0, shock: 0, heart: 0 };
}

export function reactionScope(match) {
  const legalBalls = match && match.innings ? Number(match.innings.legalBalls) || 0 : 0;
  const over = Math.min(Math.max(Math.floor(legalBalls / 6) + 1, 1), 20);
  return {
    matchId: String(match._id),
    matchNumber: match.matchNumber,
    innings: match.innings.number,
    over
  };
}

export function reactionKey(scope) {
  return `${REACTION_KEY_PREFIX}:${scope.matchId}:${scope.matchNumber}:${scope.innings}:${scope.over}`;
}

export function reactionTotal(counts) {
  return REACTION_KINDS.reduce((sum, kind) => sum + (Number(counts[kind]) || 0), 0);
}

function countsFromValues(values) {
  const counts = emptyReactionCounts();
  REACTION_KINDS.forEach((kind, index) => {
    const value = Number(values ? values[index] : 0);
    counts[kind] = Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0;
  });
  return counts;
}

function countsFromHash(hash) {
  const counts = emptyReactionCounts();
  if (!hash || typeof hash !== "object") return counts;
  for (const kind of REACTION_KINDS) {
    const value = Number(hash[kind]);
    counts[kind] = Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0;
  }
  return counts;
}

function withTimeout(promise, timeoutMs) {
  let timer;
  const guarded = Promise.resolve(promise);
  guarded.catch(() => {});
  return Promise.race([
    guarded,
    new Promise((resolve, reject) => {
      timer = setTimeout(
        () => reject(new Error(`Reactions Redis call timed out after ${timeoutMs}ms`)),
        timeoutMs
      );
    })
  ]).finally(() => clearTimeout(timer));
}

export function createReactionsService(options = {}) {
  const getClients = options.getClients || getRedis;
  const publish = options.publish || publishMessage;
  const now = options.now || Date.now;
  const setTimer = options.setTimeout || setTimeout;
  const clearTimer = options.clearTimeout || clearTimeout;
  const broadcastIntervalMs =
    options.broadcastIntervalMs !== undefined
      ? options.broadcastIntervalMs
      : REACTION_BROADCAST_INTERVAL_MS;
  const timeoutMs =
    options.timeoutMs !== undefined ? options.timeoutMs : REACTION_REDIS_TIMEOUT_MS;
  const ttlMs = options.ttlMs !== undefined ? options.ttlMs : REACTION_TTL_MS;
  const logger = options.logger || console;
  if (!Number.isFinite(broadcastIntervalMs) || broadcastIntervalMs <= 0) {
    throw new Error("Reactions broadcastIntervalMs must be a positive number");
  }
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error("Reactions timeoutMs must be a positive number");
  }
  if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
    throw new Error("Reactions ttlMs must be a positive number");
  }
  const memory = new Map();
  const broadcastState = new Map();
  let outageLogged = false;

  function commandClient() {
    let clients = null;
    try {
      clients = getClients();
    } catch {
      clients = null;
    }
    const client = clients && clients.command ? clients.command : null;
    if (!client) return null;
    if (client.status !== undefined && client.status !== "ready") return null;
    return client;
  }

  function logOutageOnce(error) {
    if (outageLogged) return;
    outageLogged = true;
    const message = error && error.message ? error.message : String(error);
    logger.warn(`Reactions: Redis unavailable, using in-memory counts: ${message}`);
  }

  function sweepMemory(at) {
    for (const [key, entry] of memory) {
      if (at - entry.updatedAt >= ttlMs) memory.delete(key);
    }
  }

  function memoryEntry(scope) {
    const key = reactionKey(scope);
    const at = now();
    if (memory.size > MEMORY_SWEEP_THRESHOLD) sweepMemory(at);
    let entry = memory.get(key);
    if (!entry || at - entry.updatedAt >= ttlMs) {
      entry = { counts: emptyReactionCounts(), updatedAt: at };
      memory.set(key, entry);
    }
    return entry;
  }

  function incrementMemory(scope, kind) {
    const entry = memoryEntry(scope);
    entry.counts[kind] += 1;
    entry.updatedAt = now();
    return { ...entry.counts };
  }

  function readMemory(scope) {
    const entry = memory.get(reactionKey(scope));
    if (!entry || now() - entry.updatedAt >= ttlMs) return emptyReactionCounts();
    return { ...entry.counts };
  }

  function broadcastMessage(scope, counts) {
    return {
      type: "reactions",
      matchId: scope.matchId,
      matchNumber: scope.matchNumber,
      innings: scope.innings,
      over: scope.over,
      counts: { ...counts },
      total: reactionTotal(counts)
    };
  }

  function flushBroadcast(matchId) {
    const state = broadcastState.get(matchId);
    if (!state || !state.pending) return false;
    const pending = state.pending;
    state.pending = null;
    state.lastSentAt = now();
    try {
      publish(matchId, broadcastMessage(pending.scope, pending.counts));
    } catch {
    }
    return true;
  }

  function scheduleBroadcast(scope, counts) {
    const matchId = scope.matchId;
    let state = broadcastState.get(matchId);
    if (!state) {
      state = { lastSentAt: 0, timer: null, pending: null };
      broadcastState.set(matchId, state);
    }
    state.pending = { scope: { ...scope }, counts: { ...counts } };
    const elapsed = now() - state.lastSentAt;
    if (elapsed >= broadcastIntervalMs && !state.timer) {
      flushBroadcast(matchId);
      return;
    }
    if (!state.timer) {
      const delay = Math.max(1, broadcastIntervalMs - elapsed);
      state.timer = setTimer(() => {
        state.timer = null;
        flushBroadcast(matchId);
      }, delay);
      if (state.timer && typeof state.timer.unref === "function") state.timer.unref();
    }
  }

  async function increment(scope, kind) {
    if (!REACTION_KINDS.includes(kind)) {
      throw new Error(`Invalid reaction kind: ${kind}`);
    }
    const client = commandClient();
    let counts;
    if (client && typeof client.eval === "function") {
      try {
        const values = await withTimeout(
          Promise.resolve().then(() =>
            client.eval(INCREMENT_SCRIPT, 1, reactionKey(scope), kind, String(ttlMs))
          ),
          timeoutMs
        );
        if (!Array.isArray(values) || values.length < REACTION_KINDS.length) {
          throw new Error("Reactions Redis reply malformed");
        }
        counts = countsFromValues(values);
        outageLogged = false;
      } catch (error) {
        logOutageOnce(error);
        counts = incrementMemory(scope, kind);
      }
    } else {
      counts = incrementMemory(scope, kind);
    }
    scheduleBroadcast(scope, counts);
    return counts;
  }

  async function counts(scope) {
    const client = commandClient();
    if (client && typeof client.hgetall === "function") {
      try {
        const hash = await withTimeout(
          Promise.resolve().then(() => client.hgetall(reactionKey(scope))),
          timeoutMs
        );
        outageLogged = false;
        return countsFromHash(hash);
      } catch (error) {
        logOutageOnce(error);
        return readMemory(scope);
      }
    }
    return readMemory(scope);
  }

  async function reset(scope) {
    if (scope) {
      memory.delete(reactionKey(scope));
      const state = broadcastState.get(scope.matchId);
      if (state) {
        if (state.timer) clearTimer(state.timer);
        broadcastState.delete(scope.matchId);
      }
      const client = commandClient();
      if (client && typeof client.del === "function") {
        try {
          await withTimeout(
            Promise.resolve().then(() => client.del(reactionKey(scope))),
            timeoutMs
          );
        } catch (error) {
          logOutageOnce(error);
        }
      }
      return;
    }
    memory.clear();
    for (const state of broadcastState.values()) {
      if (state.timer) clearTimer(state.timer);
    }
    broadcastState.clear();
  }

  function flushBroadcasts() {
    let flushed = 0;
    for (const [matchId, state] of broadcastState) {
      if (state.timer) {
        clearTimer(state.timer);
        state.timer = null;
      }
      if (flushBroadcast(matchId)) flushed += 1;
    }
    return flushed;
  }

  function close() {
    for (const state of broadcastState.values()) {
      if (state.timer) clearTimer(state.timer);
    }
    broadcastState.clear();
  }

  return { increment, counts, reset, flushBroadcasts, close };
}

let reactionsService = createReactionsService();

export function getReactionsService() {
  return reactionsService;
}

export function setReactionsService(service) {
  if (reactionsService && typeof reactionsService.close === "function") {
    reactionsService.close();
  }
  reactionsService = service || createReactionsService();
  return reactionsService;
}

export function incrementReaction(scope, kind) {
  return reactionsService.increment(scope, kind);
}

export function reactionCounts(scope) {
  return reactionsService.counts(scope);
}

export function resetReactionCounts(scope) {
  return reactionsService.reset(scope);
}
