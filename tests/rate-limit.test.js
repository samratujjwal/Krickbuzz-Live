import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../server/src/app.js";
import { connectDb, disconnectDb } from "../server/src/db.js";
import { seedUsers } from "../server/src/seed.js";
import { ensureDemoMatch } from "../server/src/engine/simulator.js";
import { Ball, ChatMessage, Counter, Match, Prediction, User } from "../server/src/models.js";
import { closeRedis, getRedis, initRedis, isRedisReady } from "../server/src/redis.js";
import {
  AUTH_RATE_LIMIT,
  AUTH_RATE_WINDOW_MS,
  CHAT_RATE_LIMIT,
  CHAT_RATE_WINDOW_MS,
  createMemoryRateLimiter,
  createRateLimiter,
  createRedisRateLimiter,
  setAuthRateLimiter,
  setChatRateLimiter
} from "../server/src/rate-limit.js";

const runId = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
const originalNodeEnv = process.env.NODE_ENV;
let app;
let signupCounter = 0;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(condition, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (!condition() && Date.now() < deadline) {
    await sleep(50);
  }
  return condition();
}

function fakeClock(start = 1000000) {
  let value = start;
  return {
    now: () => value,
    advance(ms) {
      value += ms;
      return value;
    }
  };
}

function fakeLogger() {
  const warnings = [];
  return {
    warnings,
    warn(message) {
      warnings.push(String(message));
    }
  };
}

function fakeEvalClient(handler, status = "ready") {
  const calls = [];
  return {
    status,
    calls,
    eval(...args) {
      calls.push(args);
      return handler(...args);
    }
  };
}

async function signup(name) {
  signupCounter += 1;
  const email = `rate-limit-${runId}-${signupCounter}@example.com`;
  const res = await request(app)
    .post("/api/auth/signup")
    .send({ name, email, password: "password123" });
  expect(res.status).toBe(201);
  return { token: res.body.token, user: res.body.user };
}

async function postChat(token, text) {
  return request(app)
    .post("/api/matches/demo/chat")
    .set("Authorization", `Bearer ${token}`)
    .send({ text });
}

beforeAll(async () => {
  process.env.NODE_ENV = "test";
  await connectDb(process.env.TEST_MONGODB_URI || "");
  await Promise.all([
    User.deleteMany({}),
    Match.deleteMany({}),
    Ball.deleteMany({}),
    Counter.deleteMany({}),
    Prediction.deleteMany({}),
    ChatMessage.deleteMany({})
  ]);
  await seedUsers();
  await ensureDemoMatch();
  app = createApp();
}, 180000);

afterAll(async () => {
  setChatRateLimiter();
  setAuthRateLimiter();
  await closeRedis();
  if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = originalNodeEnv;
  await disconnectDb();
}, 60000);

describe("memory rate limiter", () => {
  it("allows up to the chat limit then blocks with a retry-after inside the window", async () => {
    const clock = fakeClock();
    const limiter = createMemoryRateLimiter({
      limit: CHAT_RATE_LIMIT,
      windowMs: CHAT_RATE_WINDOW_MS,
      now: clock.now
    });
    for (let i = 0; i < CHAT_RATE_LIMIT; i += 1) {
      await expect(limiter.check("user-1")).resolves.toEqual({
        allowed: true,
        retryAfterSeconds: 0
      });
    }
    await expect(limiter.check("user-1")).resolves.toEqual({
      allowed: false,
      retryAfterSeconds: 10
    });
    clock.advance(3000);
    await expect(limiter.check("user-1")).resolves.toEqual({
      allowed: false,
      retryAfterSeconds: 7
    });
    clock.advance(6999);
    await expect(limiter.check("user-1")).resolves.toEqual({
      allowed: false,
      retryAfterSeconds: 1
    });
  });

  it("slides the window so only the oldest attempt expiring frees one slot", async () => {
    const clock = fakeClock();
    const limiter = createMemoryRateLimiter({
      limit: CHAT_RATE_LIMIT,
      windowMs: CHAT_RATE_WINDOW_MS,
      now: clock.now
    });
    for (let i = 0; i < CHAT_RATE_LIMIT; i += 1) {
      await expect(limiter.check("user-slide")).resolves.toMatchObject({ allowed: true });
      clock.advance(2000);
    }
    clock.advance(-1000);
    await expect(limiter.check("user-slide")).resolves.toEqual({
      allowed: false,
      retryAfterSeconds: 1
    });
    clock.advance(1001);
    await expect(limiter.check("user-slide")).resolves.toMatchObject({ allowed: true });
    await expect(limiter.check("user-slide")).resolves.toEqual({
      allowed: false,
      retryAfterSeconds: 2
    });
  });

  it("frees every slot once the whole window has passed", async () => {
    const clock = fakeClock();
    const limiter = createMemoryRateLimiter({
      limit: CHAT_RATE_LIMIT,
      windowMs: CHAT_RATE_WINDOW_MS,
      now: clock.now
    });
    for (let i = 0; i < CHAT_RATE_LIMIT; i += 1) {
      await limiter.check("user-expire");
    }
    await expect(limiter.check("user-expire")).resolves.toMatchObject({ allowed: false });
    clock.advance(CHAT_RATE_WINDOW_MS);
    for (let i = 0; i < CHAT_RATE_LIMIT; i += 1) {
      await expect(limiter.check("user-expire")).resolves.toMatchObject({ allowed: true });
    }
    await expect(limiter.check("user-expire")).resolves.toMatchObject({ allowed: false });
  });

  it("does not record rejected attempts against the window", async () => {
    const clock = fakeClock();
    const limiter = createMemoryRateLimiter({
      limit: CHAT_RATE_LIMIT,
      windowMs: CHAT_RATE_WINDOW_MS,
      now: clock.now
    });
    for (let i = 0; i < CHAT_RATE_LIMIT; i += 1) {
      await limiter.check("user-rejected");
    }
    clock.advance(5000);
    for (let i = 0; i < 3; i += 1) {
      await expect(limiter.check("user-rejected")).resolves.toMatchObject({ allowed: false });
    }
    clock.advance(5001);
    for (let i = 0; i < CHAT_RATE_LIMIT; i += 1) {
      await expect(limiter.check("user-rejected")).resolves.toMatchObject({ allowed: true });
    }
    await expect(limiter.check("user-rejected")).resolves.toMatchObject({ allowed: false });
  });

  it("keeps buckets separate per key and stringifies keys", async () => {
    const limiter = createMemoryRateLimiter({ limit: 1, windowMs: 10000, now: fakeClock().now });
    await expect(limiter.check("user-a")).resolves.toMatchObject({ allowed: true });
    await expect(limiter.check("user-a")).resolves.toMatchObject({ allowed: false });
    await expect(limiter.check("user-b")).resolves.toMatchObject({ allowed: true });
    await expect(limiter.check(12345)).resolves.toMatchObject({ allowed: true });
    await expect(limiter.check("12345")).resolves.toMatchObject({ allowed: false });
  });

  it("rejects invalid limiter options", () => {
    expect(() => createMemoryRateLimiter({ limit: 0, windowMs: 1000 })).toThrow();
    expect(() => createMemoryRateLimiter({ limit: 2.5, windowMs: 1000 })).toThrow();
    expect(() => createMemoryRateLimiter({ limit: 1, windowMs: 0 })).toThrow();
    expect(() => createRedisRateLimiter({ limit: 1, windowMs: -5 })).toThrow();
    expect(() => createRateLimiter({ limit: 1, windowMs: 1000, timeoutMs: 0 })).toThrow();
  });
});

describe("composite rate limiter fallback", () => {
  it("uses memory silently when there is no redis client", async () => {
    const logger = fakeLogger();
    const limiter = createRateLimiter({
      limit: 2,
      windowMs: 10000,
      getClients: () => null,
      logger
    });
    await expect(limiter.check("user-1")).resolves.toMatchObject({ allowed: true });
    await expect(limiter.check("user-1")).resolves.toMatchObject({ allowed: true });
    await expect(limiter.check("user-1")).resolves.toMatchObject({ allowed: false });
    expect(logger.warnings).toHaveLength(0);
  });

  it("uses memory silently when resolving the client throws", async () => {
    const logger = fakeLogger();
    const limiter = createRateLimiter({
      limit: 1,
      windowMs: 10000,
      getClients: () => {
        throw new Error("no clients here");
      },
      logger
    });
    await expect(limiter.check("user-1")).resolves.toMatchObject({ allowed: true });
    await expect(limiter.check("user-1")).resolves.toMatchObject({ allowed: false });
    expect(logger.warnings).toHaveLength(0);
  });

  it.each(["connecting", "error", "close", "end"])(
    "uses memory silently and never evals while the client status is %s",
    async (status) => {
      const logger = fakeLogger();
      const client = fakeEvalClient(() => {
        throw new Error("eval must not be called");
      }, status);
      const limiter = createRateLimiter({
        limit: 1,
        windowMs: 10000,
        getClients: () => ({ command: client }),
        logger
      });
      await expect(limiter.check("user-1")).resolves.toMatchObject({ allowed: true });
      await expect(limiter.check("user-1")).resolves.toMatchObject({ allowed: false });
      expect(client.calls).toHaveLength(0);
      expect(logger.warnings).toHaveLength(0);
    }
  );

  it("uses memory silently when the client has no eval", async () => {
    const logger = fakeLogger();
    const limiter = createRateLimiter({
      limit: 1,
      windowMs: 10000,
      getClients: () => ({ command: { status: "ready" } }),
      logger
    });
    await expect(limiter.check("user-1")).resolves.toMatchObject({ allowed: true });
    await expect(limiter.check("user-1")).resolves.toMatchObject({ allowed: false });
    expect(logger.warnings).toHaveLength(0);
  });

  it("falls back to memory when redis eval rejects, logs once, and still enforces the limit", async () => {
    const logger = fakeLogger();
    const client = fakeEvalClient(() => Promise.reject(new Error("connection refused")));
    const limiter = createRateLimiter({
      limit: 2,
      windowMs: 10000,
      keyPrefix: "krikbuzz:ratelimit:chat",
      getClients: () => ({ command: client }),
      logger
    });
    await expect(limiter.check("user-1")).resolves.toMatchObject({ allowed: true });
    await expect(limiter.check("user-1")).resolves.toMatchObject({ allowed: true });
    await expect(limiter.check("user-1")).resolves.toMatchObject({ allowed: false });
    expect(client.calls).toHaveLength(3);
    expect(logger.warnings).toHaveLength(1);
    expect(logger.warnings[0]).toContain("krikbuzz:ratelimit:chat");
    expect(logger.warnings[0]).toContain("connection refused");
  });

  it("logs again after a successful redis check resets the outage flag", async () => {
    const logger = fakeLogger();
    let broken = true;
    const client = fakeEvalClient(() =>
      broken ? Promise.reject(new Error("redis down")) : Promise.resolve([1, 0])
    );
    const limiter = createRateLimiter({
      limit: 5,
      windowMs: 10000,
      getClients: () => ({ command: client }),
      logger
    });
    await limiter.check("user-1");
    await limiter.check("user-1");
    expect(logger.warnings).toHaveLength(1);
    broken = false;
    await expect(limiter.check("user-1")).resolves.toEqual({
      allowed: true,
      retryAfterSeconds: 0
    });
    broken = true;
    await limiter.check("user-1");
    await limiter.check("user-1");
    expect(logger.warnings).toHaveLength(2);
  });

  it("falls back to memory when redis hangs past the timeout and logs once", async () => {
    const logger = fakeLogger();
    const client = fakeEvalClient(() => new Promise(() => {}));
    const limiter = createRateLimiter({
      limit: 1,
      windowMs: 10000,
      timeoutMs: 30,
      getClients: () => ({ command: client }),
      logger
    });
    const started = Date.now();
    await expect(limiter.check("user-1")).resolves.toMatchObject({ allowed: true });
    expect(Date.now() - started).toBeLessThan(2000);
    await expect(limiter.check("user-1")).resolves.toMatchObject({ allowed: false });
    expect(logger.warnings).toHaveLength(1);
    expect(logger.warnings[0]).toContain("timed out");
  });

  it("survives a redis eval that rejects after the timeout already fired", async () => {
    const logger = fakeLogger();
    const client = fakeEvalClient(
      () =>
        new Promise((resolve, reject) => {
          setTimeout(() => reject(new Error("late failure")), 80);
        })
    );
    const limiter = createRateLimiter({
      limit: 2,
      windowMs: 10000,
      timeoutMs: 30,
      getClients: () => ({ command: client }),
      logger
    });
    await expect(limiter.check("user-1")).resolves.toMatchObject({ allowed: true });
    await sleep(150);
    await expect(limiter.check("user-1")).resolves.toMatchObject({ allowed: true });
    expect(logger.warnings).toHaveLength(1);
  });

  it.each([
    ["null reply", null],
    ["string reply", "OK"],
    ["short array reply", [1]],
    ["non-numeric retry reply", [0, "soon"]],
    ["object reply", { allowed: true }]
  ])("falls back to memory on a malformed redis reply: %s", async (label, reply) => {
    const logger = fakeLogger();
    const client = fakeEvalClient(() => Promise.resolve(reply));
    const limiter = createRateLimiter({
      limit: 1,
      windowMs: 10000,
      getClients: () => ({ command: client }),
      logger
    });
    await expect(limiter.check("user-1")).resolves.toMatchObject({ allowed: true });
    await expect(limiter.check("user-1")).resolves.toMatchObject({ allowed: false });
    expect(logger.warnings).toHaveLength(1);
    expect(logger.warnings[0]).toContain("malformed");
  });

  it("does not consume memory budget while redis answers successfully", async () => {
    const logger = fakeLogger();
    const client = fakeEvalClient(() => Promise.resolve([1, 0]));
    const limiter = createRateLimiter({
      limit: 1,
      windowMs: 10000,
      getClients: () => ({ command: client }),
      logger
    });
    for (let i = 0; i < 4; i += 1) {
      await expect(limiter.check("user-1")).resolves.toMatchObject({ allowed: true });
    }
    await expect(limiter.memoryLimiter.check("user-1")).resolves.toMatchObject({
      allowed: true
    });
    expect(logger.warnings).toHaveLength(0);
  });
});

describe("redis rate limiter eval contract with a fake client", () => {
  it("evals one sliding-window script with the prefixed key and string arguments", async () => {
    const clock = fakeClock(1700000000000);
    const client = fakeEvalClient(() => Promise.resolve([1, 0]));
    const limiter = createRedisRateLimiter({
      limit: CHAT_RATE_LIMIT,
      windowMs: CHAT_RATE_WINDOW_MS,
      keyPrefix: "krikbuzz:ratelimit:chat",
      instanceId: "instance-test",
      now: clock.now,
      getClients: () => ({ command: client })
    });
    await expect(limiter.check("user-42")).resolves.toEqual({
      allowed: true,
      retryAfterSeconds: 0
    });
    expect(client.calls).toHaveLength(1);
    const [script, numKeys, key, nowArg, windowArg, limitArg, member] = client.calls[0];
    expect(script).toContain("ZREMRANGEBYSCORE");
    expect(script).toContain("ZCARD");
    expect(script).toContain("ZRANGE");
    expect(script).toContain("ZADD");
    expect(script).toContain("PEXPIRE");
    expect(numKeys).toBe(1);
    expect(key).toBe("krikbuzz:ratelimit:chat:user-42");
    expect(nowArg).toBe("1700000000000");
    expect(windowArg).toBe(String(CHAT_RATE_WINDOW_MS));
    expect(limitArg).toBe(String(CHAT_RATE_LIMIT));
    expect(member.startsWith("instance-test:")).toBe(true);
  });

  it("uses a unique sorted-set member per check, even across limiter instances", async () => {
    const client = fakeEvalClient(() => Promise.resolve([1, 0]));
    const options = {
      limit: CHAT_RATE_LIMIT,
      windowMs: CHAT_RATE_WINDOW_MS,
      keyPrefix: "krikbuzz:ratelimit:chat",
      instanceId: "instance-shared",
      getClients: () => ({ command: client })
    };
    const first = createRedisRateLimiter(options);
    const second = createRedisRateLimiter(options);
    await first.check("user-1");
    await second.check("user-1");
    await first.check("user-1");
    const members = client.calls.map((call) => call[6]);
    expect(new Set(members).size).toBe(3);
    expect(members.every((member) => member.startsWith("instance-shared:"))).toBe(true);
  });

  it("maps blocked replies to ceil retry-after seconds clamped to the window", async () => {
    const replies = [[0, 4500], [0, 0], [0, 999999], ["0", "10000"]];
    const client = fakeEvalClient(() => Promise.resolve(replies.shift()));
    const limiter = createRedisRateLimiter({
      limit: CHAT_RATE_LIMIT,
      windowMs: CHAT_RATE_WINDOW_MS,
      getClients: () => ({ command: client })
    });
    await expect(limiter.check("user-1")).resolves.toEqual({
      allowed: false,
      retryAfterSeconds: 5
    });
    await expect(limiter.check("user-1")).resolves.toEqual({
      allowed: false,
      retryAfterSeconds: 1
    });
    await expect(limiter.check("user-1")).resolves.toEqual({
      allowed: false,
      retryAfterSeconds: 10
    });
    await expect(limiter.check("user-1")).resolves.toEqual({
      allowed: false,
      retryAfterSeconds: 10
    });
  });

  it("throws instead of falling back when redis is unavailable or eval rejects", async () => {
    const noClient = createRedisRateLimiter({
      limit: 1,
      windowMs: 1000,
      getClients: () => null
    });
    await expect(noClient.check("user-1")).rejects.toThrow("Redis unavailable");
    const notReady = createRedisRateLimiter({
      limit: 1,
      windowMs: 1000,
      getClients: () => ({
        command: fakeEvalClient(() => Promise.resolve([1, 0]), "connecting")
      })
    });
    await expect(notReady.check("user-1")).rejects.toThrow("Redis unavailable");
    const rejecting = createRedisRateLimiter({
      limit: 1,
      windowMs: 1000,
      getClients: () => ({
        command: fakeEvalClient(() => Promise.reject(new Error("eval exploded")))
      })
    });
    await expect(rejecting.check("user-1")).rejects.toThrow("eval exploded");
    const malformed = createRedisRateLimiter({
      limit: 1,
      windowMs: 1000,
      getClients: () => ({ command: fakeEvalClient(() => Promise.resolve(null)) })
    });
    await expect(malformed.check("user-1")).rejects.toThrow("malformed");
  });
});

describe("chat route rate limit on the memory path", () => {
  afterEach(() => {
    setChatRateLimiter();
  });

  it("returns 429 with Retry-After on the sixth message and does not store it", async () => {
    setChatRateLimiter(
      createMemoryRateLimiter({ limit: CHAT_RATE_LIMIT, windowMs: CHAT_RATE_WINDOW_MS })
    );
    const rateUser = await signup("Memory Rate Fan");
    const otherUser = await signup("Memory Other Fan");
    for (let i = 1; i <= CHAT_RATE_LIMIT; i += 1) {
      const res = await postChat(rateUser.token, `memory rate message ${i}`);
      expect(res.status).toBe(201);
    }
    const sixth = await postChat(rateUser.token, "memory rate message 6");
    expect(sixth.status).toBe(429);
    expect(sixth.body.error.code).toBe("RATE_LIMITED");
    const retryAfter = Number(sixth.headers["retry-after"]);
    expect(Number.isInteger(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(10);
    expect(sixth.body.error.message).toContain(`Try again in ${retryAfter} seconds`);
    expect(await ChatMessage.countDocuments({ userId: rateUser.user.id })).toBe(CHAT_RATE_LIMIT);
    const other = await postChat(otherUser.token, "other fan still posts");
    expect(other.status).toBe(201);
  });
});

describe.skipIf(!process.env.REDIS_URL)("rate limiter redis integration", () => {
  const trackedKeys = [];

  function trackKey(key) {
    trackedKeys.push(key);
    return key;
  }

  function chatLimiter(instanceId) {
    return createRateLimiter({
      limit: CHAT_RATE_LIMIT,
      windowMs: CHAT_RATE_WINDOW_MS,
      keyPrefix: "krikbuzz:ratelimit:chat",
      instanceId
    });
  }

  function authLimiter(instanceId) {
    return createRateLimiter({
      limit: AUTH_RATE_LIMIT,
      windowMs: AUTH_RATE_WINDOW_MS,
      keyPrefix: "krikbuzz:ratelimit:auth",
      instanceId
    });
  }

  beforeAll(async () => {
    const clients = initRedis({ url: process.env.REDIS_URL });
    expect(clients).not.toBeNull();
    expect(await waitFor(() => isRedisReady())).toBe(true);
  }, 30000);

  afterEach(async () => {
    setChatRateLimiter();
    setAuthRateLimiter();
    process.env.NODE_ENV = "test";
    const clients = getRedis();
    if (clients && trackedKeys.length > 0) {
      await clients.command.del(...trackedKeys.splice(0));
    } else {
      trackedKeys.length = 0;
    }
  });

  afterAll(async () => {
    await closeRedis();
  }, 30000);

  it("shares the chat limit across two instances: 3 plus 2, sixth blocked on either", async () => {
    const key = `test-chat-split-${runId}`;
    const fullKey = trackKey(`krikbuzz:ratelimit:chat:${key}`);
    const instanceA = chatLimiter("instance-a");
    const instanceB = chatLimiter("instance-b");
    for (let i = 0; i < 3; i += 1) {
      await expect(instanceA.check(key)).resolves.toMatchObject({ allowed: true });
    }
    for (let i = 0; i < 2; i += 1) {
      await expect(instanceB.check(key)).resolves.toMatchObject({ allowed: true });
    }
    for (const instance of [instanceA, instanceB]) {
      const blocked = await instance.check(key);
      expect(blocked.allowed).toBe(false);
      expect(blocked.retryAfterSeconds).toBeGreaterThanOrEqual(1);
      expect(blocked.retryAfterSeconds).toBeLessThanOrEqual(10);
    }
    const command = getRedis().command;
    expect(await command.zcard(fullKey)).toBe(CHAT_RATE_LIMIT);
    const pttl = await command.pttl(fullKey);
    expect(pttl).toBeGreaterThan(0);
    expect(pttl).toBeLessThanOrEqual(CHAT_RATE_WINDOW_MS);
  });

  it("allows exactly five of a concurrent burst split across two instances", async () => {
    const key = `test-chat-burst-${runId}`;
    const fullKey = trackKey(`krikbuzz:ratelimit:chat:${key}`);
    const instanceA = chatLimiter("instance-a");
    const instanceB = chatLimiter("instance-b");
    const attempts = Array.from({ length: 12 }, (_, index) =>
      (index % 2 === 0 ? instanceA : instanceB).check(key)
    );
    const results = await Promise.all(attempts);
    expect(results.filter((result) => result.allowed)).toHaveLength(CHAT_RATE_LIMIT);
    const blocked = results.filter((result) => !result.allowed);
    expect(blocked).toHaveLength(12 - CHAT_RATE_LIMIT);
    expect(
      blocked.every(
        (result) => result.retryAfterSeconds >= 1 && result.retryAfterSeconds <= 10
      )
    ).toBe(true);
    expect(await getRedis().command.zcard(fullKey)).toBe(CHAT_RATE_LIMIT);
  });

  it("shares the auth limit across two instances: 6 plus 4, eleventh blocked on either", async () => {
    const key = `test-auth-split-${runId}`;
    const fullKey = trackKey(`krikbuzz:ratelimit:auth:${key}`);
    const instanceA = authLimiter("instance-a");
    const instanceB = authLimiter("instance-b");
    for (let i = 0; i < 6; i += 1) {
      await expect(instanceA.check(key)).resolves.toMatchObject({ allowed: true });
    }
    for (let i = 0; i < 4; i += 1) {
      await expect(instanceB.check(key)).resolves.toMatchObject({ allowed: true });
    }
    for (const instance of [instanceA, instanceB]) {
      const blocked = await instance.check(key);
      expect(blocked.allowed).toBe(false);
      expect(blocked.retryAfterSeconds).toBeGreaterThanOrEqual(1);
      expect(blocked.retryAfterSeconds).toBeLessThanOrEqual(60);
    }
    const command = getRedis().command;
    expect(await command.zcard(fullKey)).toBe(AUTH_RATE_LIMIT);
    const pttl = await command.pttl(fullKey);
    expect(pttl).toBeGreaterThan(0);
    expect(pttl).toBeLessThanOrEqual(AUTH_RATE_WINDOW_MS);
  });

  it("expires the redis key with the window and then allows again", async () => {
    const key = `test-expiry-${runId}`;
    const fullKey = trackKey(`krikbuzz:ratelimit:chat:${key}`);
    const limiter = createRateLimiter({
      limit: 2,
      windowMs: 500,
      keyPrefix: "krikbuzz:ratelimit:chat",
      instanceId: "instance-expiry"
    });
    await expect(limiter.check(key)).resolves.toMatchObject({ allowed: true });
    await expect(limiter.check(key)).resolves.toMatchObject({ allowed: true });
    await expect(limiter.check(key)).resolves.toEqual({
      allowed: false,
      retryAfterSeconds: 1
    });
    const command = getRedis().command;
    expect(await command.exists(fullKey)).toBe(1);
    const pttl = await command.pttl(fullKey);
    expect(pttl).toBeGreaterThan(0);
    expect(pttl).toBeLessThanOrEqual(500);
    await sleep(700);
    expect(await command.exists(fullKey)).toBe(0);
    await expect(limiter.check(key)).resolves.toMatchObject({ allowed: true });
  });

  it("returns 429 with Retry-After on the sixth chat message through redis", async () => {
    setChatRateLimiter();
    const rateUser = await signup("Redis Rate Fan");
    const fullKey = trackKey(`krikbuzz:ratelimit:chat:${rateUser.user.id}`);
    for (let i = 1; i <= CHAT_RATE_LIMIT; i += 1) {
      const res = await postChat(rateUser.token, `redis rate message ${i}`);
      expect(res.status).toBe(201);
    }
    const sixth = await postChat(rateUser.token, "redis rate message 6");
    expect(sixth.status).toBe(429);
    expect(sixth.body.error.code).toBe("RATE_LIMITED");
    const retryAfter = Number(sixth.headers["retry-after"]);
    expect(Number.isInteger(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(10);
    expect(await ChatMessage.countDocuments({ userId: rateUser.user.id })).toBe(CHAT_RATE_LIMIT);
    expect(await getRedis().command.zcard(fullKey)).toBe(CHAT_RATE_LIMIT);
  });

  it("returns 429 with Retry-After 60 on the eleventh auth attempt through redis", async () => {
    const ipKeys = ["127.0.0.1", "::ffff:127.0.0.1", "::1"].map((ip) =>
      trackKey(`krikbuzz:ratelimit:auth:${ip}`)
    );
    await getRedis().command.del(...ipKeys);
    setAuthRateLimiter();
    process.env.NODE_ENV = "production";
    try {
      const statuses = [];
      for (let attempt = 0; attempt < AUTH_RATE_LIMIT + 1; attempt += 1) {
        const res = await request(app)
          .post("/api/auth/login")
          .send({ email: "fan@krikbuzz.live", password: "wrong-password" });
        statuses.push(res.status);
        if (attempt === AUTH_RATE_LIMIT) {
          expect(res.body.error.code).toBe("RATE_LIMITED");
          expect(res.headers["retry-after"]).toBe("60");
        }
      }
      expect(statuses.slice(0, AUTH_RATE_LIMIT).every((status) => status === 401)).toBe(true);
      expect(statuses[AUTH_RATE_LIMIT]).toBe(429);
      let recorded = 0;
      for (const ipKey of ipKeys) {
        recorded += await getRedis().command.zcard(ipKey);
      }
      expect(recorded).toBe(AUTH_RATE_LIMIT);
    } finally {
      process.env.NODE_ENV = "test";
      await getRedis().command.del(...ipKeys);
    }
  });
});
