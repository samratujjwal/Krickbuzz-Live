import { config } from "./config.js";
import { getRedis } from "./redis.js";

export const CHAT_RATE_LIMIT = 5;
export const CHAT_RATE_WINDOW_MS = 10000;
export const AUTH_RATE_LIMIT = 10;
export const AUTH_RATE_WINDOW_MS = 60000;
export const REACTION_RATE_LIMIT = 10;
export const REACTION_RATE_WINDOW_MS = 10000;
export const RATE_LIMITER_REDIS_TIMEOUT_MS = 500;

const CHAT_KEY_PREFIX = "krikbuzz:ratelimit:chat";
const AUTH_KEY_PREFIX = "krikbuzz:ratelimit:auth";
const REACTION_KEY_PREFIX = "krikbuzz:ratelimit:reactions";
const MEMORY_SWEEP_THRESHOLD = 10000;

const SLIDING_WINDOW_SCRIPT = [
  'local now = tonumber(ARGV[1])',
  'local window = tonumber(ARGV[2])',
  'local limit = tonumber(ARGV[3])',
  'redis.call("ZREMRANGEBYSCORE", KEYS[1], "-inf", now - window)',
  'if redis.call("ZCARD", KEYS[1]) >= limit then',
  '  local oldest = redis.call("ZRANGE", KEYS[1], 0, 0, "WITHSCORES")',
  '  local retry = window',
  '  if oldest[2] then retry = window - (now - tonumber(oldest[2])) end',
  '  if retry < 1 then retry = 1 end',
  '  return {0, retry}',
  'end',
  'redis.call("ZADD", KEYS[1], now, ARGV[4])',
  'redis.call("PEXPIRE", KEYS[1], window)',
  'return {1, 0}'
].join("\n");

let memberCounter = 0;

function validateOptions(limit, windowMs) {
  if (!Number.isInteger(limit) || limit <= 0) {
    throw new Error("Rate limiter limit must be a positive integer");
  }
  if (!Number.isFinite(windowMs) || windowMs <= 0) {
    throw new Error("Rate limiter windowMs must be a positive number");
  }
}

function retryAfterSeconds(retryMs, windowMs) {
  const seconds = Math.ceil(retryMs / 1000);
  return Math.min(Math.max(1, seconds), Math.max(1, Math.ceil(windowMs / 1000)));
}

function resolveCommandClient(getClients) {
  let clients = null;
  try {
    clients = getClients();
  } catch {
    clients = null;
  }
  return clients && clients.command ? clients.command : null;
}

function clientUsable(client) {
  if (!client || typeof client.eval !== "function") return false;
  return client.status === undefined || client.status === "ready";
}

export function createMemoryRateLimiter(options = {}) {
  const limit = options.limit;
  const windowMs = options.windowMs;
  validateOptions(limit, windowMs);
  const now = options.now || Date.now;
  const attemptsByKey = new Map();

  function sweep(at) {
    for (const [key, timestamps] of attemptsByKey) {
      const recent = timestamps.filter((timestamp) => at - timestamp < windowMs);
      if (recent.length === 0) attemptsByKey.delete(key);
      else attemptsByKey.set(key, recent);
    }
  }

  return {
    limit,
    windowMs,
    async check(key) {
      const at = now();
      const mapKey = String(key);
      if (attemptsByKey.size > MEMORY_SWEEP_THRESHOLD) sweep(at);
      const recent = (attemptsByKey.get(mapKey) || []).filter(
        (timestamp) => at - timestamp < windowMs
      );
      if (recent.length >= limit) {
        attemptsByKey.set(mapKey, recent);
        return {
          allowed: false,
          retryAfterSeconds: retryAfterSeconds(windowMs - (at - recent[0]), windowMs)
        };
      }
      recent.push(at);
      attemptsByKey.set(mapKey, recent);
      return { allowed: true, retryAfterSeconds: 0 };
    }
  };
}

async function checkRedis(client, fullKey, limit, windowMs, now, instanceId) {
  const at = now();
  memberCounter += 1;
  const member = `${instanceId}:${memberCounter}`;
  const result = await client.eval(
    SLIDING_WINDOW_SCRIPT,
    1,
    fullKey,
    String(at),
    String(windowMs),
    String(limit),
    member
  );
  if (!Array.isArray(result) || result.length < 2) {
    throw new Error("Rate limiter Redis reply malformed");
  }
  const allowed = Number(result[0]) === 1;
  const retryMs = Number(result[1]);
  if (!Number.isFinite(retryMs)) {
    throw new Error("Rate limiter Redis reply malformed");
  }
  return {
    allowed,
    retryAfterSeconds: allowed ? 0 : retryAfterSeconds(retryMs, windowMs)
  };
}

export function createRedisRateLimiter(options = {}) {
  const limit = options.limit;
  const windowMs = options.windowMs;
  validateOptions(limit, windowMs);
  const keyPrefix = options.keyPrefix || "krikbuzz:ratelimit";
  const getClients = options.getClients || getRedis;
  const now = options.now || Date.now;
  const instanceId = options.instanceId || config.instanceId;

  return {
    limit,
    windowMs,
    keyPrefix,
    async check(key) {
      const client = resolveCommandClient(getClients);
      if (!clientUsable(client)) throw new Error("Redis unavailable");
      return checkRedis(client, `${keyPrefix}:${String(key)}`, limit, windowMs, now, instanceId);
    }
  };
}

function withTimeout(promise, timeoutMs) {
  let timer;
  const guarded = Promise.resolve(promise);
  guarded.catch(() => {});
  return Promise.race([
    guarded,
    new Promise((resolve, reject) => {
      timer = setTimeout(
        () => reject(new Error(`Redis rate limit check timed out after ${timeoutMs}ms`)),
        timeoutMs
      );
    })
  ]).finally(() => clearTimeout(timer));
}

export function createRateLimiter(options = {}) {
  const limit = options.limit;
  const windowMs = options.windowMs;
  validateOptions(limit, windowMs);
  const keyPrefix = options.keyPrefix || "krikbuzz:ratelimit";
  const getClients = options.getClients || getRedis;
  const now = options.now || Date.now;
  const instanceId = options.instanceId || config.instanceId;
  const logger = options.logger || console;
  const timeoutMs =
    options.timeoutMs !== undefined ? options.timeoutMs : RATE_LIMITER_REDIS_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error("Rate limiter timeoutMs must be a positive number");
  }
  const memoryLimiter =
    options.memoryLimiter || createMemoryRateLimiter({ limit, windowMs, now });
  let outageLogged = false;

  return {
    limit,
    windowMs,
    keyPrefix,
    memoryLimiter,
    async check(key) {
      const client = resolveCommandClient(getClients);
      if (!clientUsable(client)) return memoryLimiter.check(key);
      try {
        const result = await withTimeout(
          checkRedis(client, `${keyPrefix}:${String(key)}`, limit, windowMs, now, instanceId),
          timeoutMs
        );
        outageLogged = false;
        return result;
      } catch (error) {
        if (!outageLogged) {
          outageLogged = true;
          const message = error && error.message ? error.message : String(error);
          logger.warn(
            `Rate limiter (${keyPrefix}): Redis unavailable, using in-memory limits: ${message}`
          );
        }
        return memoryLimiter.check(key);
      }
    }
  };
}

function createChatRateLimiter() {
  return createRateLimiter({
    limit: CHAT_RATE_LIMIT,
    windowMs: CHAT_RATE_WINDOW_MS,
    keyPrefix: CHAT_KEY_PREFIX
  });
}

function createAuthRateLimiter() {
  return createRateLimiter({
    limit: AUTH_RATE_LIMIT,
    windowMs: AUTH_RATE_WINDOW_MS,
    keyPrefix: AUTH_KEY_PREFIX
  });
}

function createReactionRateLimiter() {
  return createRateLimiter({
    limit: REACTION_RATE_LIMIT,
    windowMs: REACTION_RATE_WINDOW_MS,
    keyPrefix: REACTION_KEY_PREFIX
  });
}

let chatRateLimiter = createChatRateLimiter();
let authRateLimiter = createAuthRateLimiter();
let reactionRateLimiter = createReactionRateLimiter();

export function getChatRateLimiter() {
  return chatRateLimiter;
}

export function setChatRateLimiter(limiter) {
  chatRateLimiter = limiter || createChatRateLimiter();
  return chatRateLimiter;
}

export function getAuthRateLimiter() {
  return authRateLimiter;
}

export function setAuthRateLimiter(limiter) {
  authRateLimiter = limiter || createAuthRateLimiter();
  return authRateLimiter;
}

export function getReactionRateLimiter() {
  return reactionRateLimiter;
}

export function setReactionRateLimiter(limiter) {
  reactionRateLimiter = limiter || createReactionRateLimiter();
  return reactionRateLimiter;
}
