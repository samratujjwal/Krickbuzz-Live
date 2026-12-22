import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import mongoose from "mongoose";
import { createApp } from "../server/src/app.js";
import { connectDb, disconnectDb } from "../server/src/db.js";
import { Ball, ChatMessage, Counter, Match, Prediction, User } from "../server/src/models.js";
import { closeRedis, getRedis, initRedis, isRedisReady } from "../server/src/redis.js";
import {
  LEADERBOARD_CACHE_KEY,
  cachedLeaderboard,
  createLeaderboardCache,
  leaderboardCacheMember,
  parseLeaderboardCacheMember,
  rebuildLeaderboardCache,
  rebuildLeaderboardCacheWhenReady,
  setLeaderboardCache
} from "../server/src/services/leaderboard-cache.js";
import { leaderboardData, scoreOver } from "../server/src/services/predictions.js";

const runId = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
const originalNodeEnv = process.env.NODE_ENV;
const BASE_CREATED_AT = 1700000000000;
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

function fakeLogger() {
  const warnings = [];
  return {
    warnings,
    warn(message) {
      warnings.push(String(message));
    }
  };
}

function hexId(n) {
  return n.toString(16).padStart(24, "0");
}

function userDoc({ id, name, points = 0, createdAtMs = BASE_CREATED_AT, previousRank = null }) {
  return {
    _id: new mongoose.Types.ObjectId(id),
    name: name || `Fan ${id.slice(-4)}`,
    email: `s6-${id}@example.com`,
    passwordHash: "not-a-real-hash",
    role: "fan",
    totalPoints: points,
    previousRank,
    createdAt: new Date(createdAtMs),
    updatedAt: new Date(createdAtMs),
    __v: 0
  };
}

async function resetUsers(docs) {
  await Promise.all([User.deleteMany({}), Prediction.deleteMany({}), Ball.deleteMany({})]);
  if (docs.length > 0) await User.collection.insertMany(docs);
  return docs;
}

function standardUsers() {
  return [
    userDoc({ id: hexId(1), name: "Alpha Fan", points: 30, createdAtMs: BASE_CREATED_AT, previousRank: 2 }),
    userDoc({ id: hexId(2), name: "Bravo Fan", points: 30, createdAtMs: BASE_CREATED_AT + 1000, previousRank: 1 }),
    userDoc({ id: hexId(3), name: "Charlie Fan", points: 10, createdAtMs: BASE_CREATED_AT + 2000 }),
    userDoc({ id: hexId(4), name: "Delta Fan", points: 0, createdAtMs: BASE_CREATED_AT + 3000, previousRank: 4 })
  ];
}

function bigDataset() {
  const docs = [];
  for (let i = 1; i <= 55; i += 1) {
    docs.push(
      userDoc({
        id: hexId(i),
        name: `Fan ${String(i).padStart(2, "0")}`,
        points: 200 - Math.floor((i - 1) / 3) * 10,
        createdAtMs: BASE_CREATED_AT + i * 1000,
        previousRank: i % 5 === 0 ? null : 56 - i
      })
    );
  }
  return docs;
}

async function mongoLeaderboard(userId = null) {
  setLeaderboardCache(
    createLeaderboardCache({ getClients: () => null, logger: fakeLogger() })
  );
  return leaderboardData(userId);
}

function sortedFakeEntries(map) {
  return [...map.entries()]
    .map(([member, score]) => ({ member, score }))
    .sort((a, b) => b.score - a.score || (a.member < b.member ? 1 : a.member > b.member ? -1 : 0));
}

function fakeRedisClient() {
  const store = new Map();
  const calls = [];
  function bucket(key) {
    if (!store.has(key)) store.set(key, new Map());
    return store.get(key);
  }
  return {
    status: "ready",
    store,
    calls,
    async del(...keys) {
      calls.push(["del", ...keys]);
      let removed = 0;
      for (const key of keys) {
        if (store.delete(key)) removed += 1;
      }
      return removed;
    },
    async zadd(key, ...pairs) {
      calls.push(["zadd", key, ...pairs]);
      const map = bucket(key);
      let added = 0;
      for (let i = 0; i < pairs.length; i += 2) {
        if (!map.has(pairs[i + 1])) added += 1;
        map.set(pairs[i + 1], Number(pairs[i]));
      }
      return added;
    },
    async rename(source, target) {
      calls.push(["rename", source, target]);
      if (!store.has(source)) throw new Error("ERR no such key");
      store.set(target, store.get(source));
      store.delete(source);
      return "OK";
    },
    async zcard(key) {
      calls.push(["zcard", key]);
      return store.has(key) ? store.get(key).size : 0;
    },
    async zrevrange(key, start, stop, withScores) {
      calls.push(["zrevrange", key, start, stop, withScores]);
      const entries = store.has(key) ? sortedFakeEntries(store.get(key)) : [];
      const end = stop === -1 ? entries.length : stop + 1;
      const slice = entries.slice(start, end);
      if (withScores !== "WITHSCORES") return slice.map((entry) => entry.member);
      return slice.flatMap((entry) => [entry.member, String(entry.score)]);
    },
    async zrevrank(key, member) {
      calls.push(["zrevrank", key, member]);
      if (!store.has(key)) return null;
      const index = sortedFakeEntries(store.get(key)).findIndex((entry) => entry.member === member);
      return index === -1 ? null : index;
    },
    async zscore(key, member) {
      calls.push(["zscore", key, member]);
      if (!store.has(key) || !store.get(key).has(member)) return null;
      return String(store.get(key).get(member));
    }
  };
}

function failingRedisClient(message = "connection refused") {
  const methods = ["del", "zadd", "rename", "zcard", "zrevrange", "zrevrank", "zscore"];
  const client = { status: "ready", calls: [] };
  for (const method of methods) {
    client[method] = async (...args) => {
      client.calls.push([method, ...args]);
      throw new Error(message);
    };
  }
  return client;
}

function hangingRedisClient() {
  const methods = ["del", "zadd", "rename", "zcard", "zrevrange", "zrevrank", "zscore"];
  const client = { status: "ready", calls: [] };
  for (const method of methods) {
    client[method] = (...args) => {
      client.calls.push([method, ...args]);
      return new Promise(() => {});
    };
  }
  return client;
}

function makeCache(client, options = {}) {
  return createLeaderboardCache({
    getClients: () => ({ command: client }),
    logger: fakeLogger(),
    instanceId: "s6-test",
    ...options
  });
}

async function populateFake(client, docs) {
  for (const doc of docs) {
    await client.zadd(LEADERBOARD_CACHE_KEY, doc.totalPoints, leaderboardCacheMember(doc));
  }
  client.calls.length = 0;
}

function callMethods(client) {
  return client.calls.map((call) => call[0]);
}

async function seedScorableOver(userId, bucket = "0-5") {
  await Prediction.create({
    userId,
    matchId: "demo",
    matchNumber: 1,
    innings: 1,
    over: 1,
    bucket,
    status: "open"
  });
  const runsPerBall = [1, 1, 1, 1, 0, 0];
  await Ball.insertMany(
    runsPerBall.map((runs, index) => ({
      matchId: "demo",
      seq: index + 1,
      matchNumber: 1,
      innings: 1,
      over: 1,
      ballInOver: index + 1,
      legal: true,
      runs,
      batRuns: runs,
      extraType: "none",
      extraRuns: 0,
      wicket: false,
      batter: "Test Batter",
      bowler: "Test Bowler",
      commentary: "Test ball",
      scoreAfter: { runs: runsPerBall.slice(0, index + 1).reduce((sum, value) => sum + value, 0), wickets: 0, legalBalls: index + 1 }
    }))
  );
}

async function signup(name) {
  signupCounter += 1;
  const email = `leaderboard-cache-${runId}-${signupCounter}@example.com`;
  const res = await request(app)
    .post("/api/auth/signup")
    .send({ name, email, password: "password123" });
  expect(res.status).toBe(201);
  return { token: res.body.token, user: res.body.user, email };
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
  app = createApp();
}, 180000);

afterEach(() => {
  setLeaderboardCache();
});

afterAll(async () => {
  setLeaderboardCache();
  await closeRedis();
  if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = originalNodeEnv;
  await disconnectDb();
}, 60000);

describe("leaderboard cache member encoding", () => {
  it("round-trips user ids through encode and parse", () => {
    const ids = [hexId(1), hexId(255), "abcdef0123456789abcdef01", "ffffffffffffffffffffffff", "000000000000000000000000"];
    for (const id of ids) {
      const member = leaderboardCacheMember({ _id: id, createdAt: new Date(BASE_CREATED_AT) });
      expect(member).toMatch(/^\d{13}:[0-9a-f]{24}$/);
      expect(parseLeaderboardCacheMember(member)).toBe(id);
    }
    const upper = leaderboardCacheMember({ _id: "ABCDEF0123456789ABCDEF01", createdAt: BASE_CREATED_AT });
    expect(parseLeaderboardCacheMember(upper)).toBe("abcdef0123456789abcdef01");
    const named = leaderboardCacheMember({ _id: "admin", createdAt: BASE_CREATED_AT });
    expect(parseLeaderboardCacheMember(named)).toBe("admin");
  });

  it("rejects malformed members when parsing", () => {
    expect(parseLeaderboardCacheMember(null)).toBeNull();
    expect(parseLeaderboardCacheMember(undefined)).toBeNull();
    expect(parseLeaderboardCacheMember(42)).toBeNull();
    expect(parseLeaderboardCacheMember("")).toBeNull();
    expect(parseLeaderboardCacheMember("garbage-member")).toBeNull();
    expect(parseLeaderboardCacheMember(`123:${hexId(1)}`)).toBeNull();
    expect(parseLeaderboardCacheMember(`123456789012:${hexId(1)}`)).toBeNull();
    expect(parseLeaderboardCacheMember("1234567890123:")).toBeNull();
  });

  it("orders by points desc, then createdAt asc, then same-ms id asc", () => {
    const users = [
      { _id: hexId(3), totalPoints: 30, createdAt: BASE_CREATED_AT + 2000 },
      { _id: hexId(2), totalPoints: 30, createdAt: BASE_CREATED_AT },
      { _id: hexId(1), totalPoints: 30, createdAt: BASE_CREATED_AT },
      { _id: hexId(4), totalPoints: 40, createdAt: BASE_CREATED_AT + 3000 },
      { _id: hexId(5), totalPoints: 10, createdAt: BASE_CREATED_AT - 1000 }
    ];
    const ordered = users
      .map((user) => ({ id: user._id, score: user.totalPoints, member: leaderboardCacheMember(user) }))
      .sort((a, b) => b.score - a.score || (a.member < b.member ? 1 : a.member > b.member ? -1 : 0))
      .map((entry) => entry.id);
    expect(ordered).toEqual([hexId(4), hexId(1), hexId(2), hexId(3), hexId(5)]);
    const earlier = leaderboardCacheMember({ _id: hexId(9), createdAt: BASE_CREATED_AT });
    const later = leaderboardCacheMember({ _id: hexId(9), createdAt: BASE_CREATED_AT + 1 });
    expect(earlier > later).toBe(true);
    const smallerId = leaderboardCacheMember({ _id: hexId(1), createdAt: BASE_CREATED_AT });
    const largerId = leaderboardCacheMember({ _id: hexId(2), createdAt: BASE_CREATED_AT });
    expect(smallerId > largerId).toBe(true);
  });

  it("clamps missing and out-of-range createdAt values", () => {
    expect(leaderboardCacheMember({ _id: hexId(1) }).startsWith("9999999999999:")).toBe(true);
    expect(
      leaderboardCacheMember({ _id: hexId(1), createdAt: new Date(99999999999999) }).startsWith("0000000000000:")
    ).toBe(true);
    expect(
      leaderboardCacheMember({ _id: hexId(1), createdAt: new Date(-5000) }).startsWith("9999999999999:")
    ).toBe(true);
    expect(parseLeaderboardCacheMember(leaderboardCacheMember({ _id: hexId(7) }))).toBe(hexId(7));
  });
});

describe("leaderboard cache with a fake redis client", () => {
  it("read hit is byte-identical to the mongo path including movement and me outside the top 50", async () => {
    const docs = await resetUsers(bigDataset());
    const meOutside = hexId(55);
    const mongoOutside = await mongoLeaderboard(meOutside);
    const mongoInside = await mongoLeaderboard(hexId(1));
    const mongoAnonymous = await mongoLeaderboard(null);
    const mongoUnknown = await mongoLeaderboard(hexId(999));
    const client = fakeRedisClient();
    await populateFake(client, docs);
    const cache = makeCache(client, { initiallyDirty: false });
    setLeaderboardCache(cache);
    const cachedOutside = await leaderboardData(meOutside);
    expect(JSON.stringify(cachedOutside)).toBe(JSON.stringify(mongoOutside));
    expect(cachedOutside.leaderboard).toHaveLength(50);
    expect(cachedOutside.leaderboard[0]).toEqual({
      rank: 1,
      userId: hexId(1),
      name: "Fan 01",
      points: 200,
      movement: 54
    });
    expect(cachedOutside.me).toEqual({ rank: 55, points: 20, movement: 0 });
    expect(callMethods(client)).toContain("zrevrank");
    expect(callMethods(client)).toContain("zscore");
    expect(callMethods(client)).not.toContain("del");
    expect(callMethods(client)).not.toContain("rename");
    expect(callMethods(client)).not.toContain("zadd");
    expect(JSON.stringify(await leaderboardData(hexId(1)))).toBe(JSON.stringify(mongoInside));
    expect(JSON.stringify(await leaderboardData(null))).toBe(JSON.stringify(mongoAnonymous));
    expect(JSON.stringify(await leaderboardData(hexId(999)))).toBe(JSON.stringify(mongoUnknown));
    expect(cache.isDirty()).toBe(false);
  });

  it("rebuilds the sorted set from mongo and then reads identical data", async () => {
    const docs = await resetUsers(standardUsers());
    const mongo = await mongoLeaderboard(hexId(4));
    const client = fakeRedisClient();
    const cache = makeCache(client);
    expect(cache.isDirty()).toBe(true);
    await expect(cache.rebuild()).resolves.toBe(true);
    expect(cache.isDirty()).toBe(false);
    expect([...client.store.keys()]).toEqual([LEADERBOARD_CACHE_KEY]);
    const stored = client.store.get(LEADERBOARD_CACHE_KEY);
    expect(stored.size).toBe(docs.length);
    for (const doc of docs) {
      expect(stored.get(leaderboardCacheMember(doc))).toBe(doc.totalPoints);
    }
    expect(JSON.stringify(await cache.read(hexId(4), 50))).toBe(JSON.stringify(mongo));
  });

  it("rebuild with no users deletes the key and reads an empty leaderboard", async () => {
    await resetUsers([]);
    const client = fakeRedisClient();
    await client.zadd(LEADERBOARD_CACHE_KEY, 99, "stale-member");
    const cache = makeCache(client);
    await expect(cache.rebuild()).resolves.toBe(true);
    expect(client.store.has(LEADERBOARD_CACHE_KEY)).toBe(false);
    await expect(cache.read(null, 50)).resolves.toEqual({ leaderboard: [], me: null });
    expect(JSON.stringify(await mongoLeaderboard(null))).toBe(
      JSON.stringify({ leaderboard: [], me: null })
    );
  });

  it("count mismatch marks dirty and rebuilds to the mongo truth", async () => {
    const docs = await resetUsers(standardUsers());
    const mongo = await mongoLeaderboard(hexId(3));
    const client = fakeRedisClient();
    await populateFake(client, docs.slice(0, 3));
    const cache = makeCache(client, { initiallyDirty: false });
    const result = await cache.read(hexId(3), 50);
    expect(JSON.stringify(result)).toBe(JSON.stringify(mongo));
    expect(callMethods(client)).toContain("rename");
    expect(client.store.get(LEADERBOARD_CACHE_KEY).size).toBe(docs.length);
    expect(cache.isDirty()).toBe(false);
  });

  it("malformed member self-heals through a rebuild", async () => {
    const docs = await resetUsers(standardUsers());
    const mongo = await mongoLeaderboard(null);
    const client = fakeRedisClient();
    await populateFake(client, docs);
    const stored = client.store.get(LEADERBOARD_CACHE_KEY);
    stored.delete(leaderboardCacheMember(docs[0]));
    stored.set("garbage-member", 30);
    const cache = makeCache(client, { initiallyDirty: false });
    const result = await cache.read(null, 50);
    expect(JSON.stringify(result)).toBe(JSON.stringify(mongo));
    expect(callMethods(client)).toContain("rename");
    expect(client.store.get(LEADERBOARD_CACHE_KEY).has("garbage-member")).toBe(false);
    expect(cache.isDirty()).toBe(false);
  });

  it("score mismatch self-heals through a rebuild", async () => {
    const docs = await resetUsers(standardUsers());
    const mongo = await mongoLeaderboard(null);
    const client = fakeRedisClient();
    await populateFake(client, docs);
    const stored = client.store.get(LEADERBOARD_CACHE_KEY);
    stored.set(leaderboardCacheMember(docs[3]), 999);
    const cache = makeCache(client, { initiallyDirty: false });
    const result = await cache.read(null, 50);
    expect(JSON.stringify(result)).toBe(JSON.stringify(mongo));
    expect(result.leaderboard[3].points).toBe(0);
    expect(callMethods(client)).toContain("rename");
    expect(client.store.get(LEADERBOARD_CACHE_KEY).get(leaderboardCacheMember(docs[3]))).toBe(0);
    expect(cache.isDirty()).toBe(false);
  });

  it("stale member from a changed createdAt self-heals through a rebuild", async () => {
    const docs = await resetUsers(standardUsers());
    const mongo = await mongoLeaderboard(null);
    const client = fakeRedisClient();
    await populateFake(client, docs);
    const stored = client.store.get(LEADERBOARD_CACHE_KEY);
    const stale = leaderboardCacheMember({
      _id: docs[2]._id,
      createdAt: new Date(BASE_CREATED_AT + 999000)
    });
    stored.delete(leaderboardCacheMember(docs[2]));
    stored.set(stale, docs[2].totalPoints);
    const cache = makeCache(client, { initiallyDirty: false });
    const result = await cache.read(null, 50);
    expect(JSON.stringify(result)).toBe(JSON.stringify(mongo));
    expect(callMethods(client)).toContain("rename");
    expect(client.store.get(LEADERBOARD_CACHE_KEY).has(stale)).toBe(false);
    expect(cache.isDirty()).toBe(false);
  });

  it("redis errors fall back to mongo and log once across repeated reads", async () => {
    await resetUsers(standardUsers());
    const mongo = await mongoLeaderboard(hexId(2));
    const logger = fakeLogger();
    const cache = makeCache(failingRedisClient(), { initiallyDirty: false, logger });
    setLeaderboardCache(cache);
    expect(JSON.stringify(await leaderboardData(hexId(2)))).toBe(JSON.stringify(mongo));
    expect(JSON.stringify(await leaderboardData(hexId(2)))).toBe(JSON.stringify(mongo));
    expect(logger.warnings).toHaveLength(1);
    expect(logger.warnings[0]).toContain("Leaderboard cache");
    expect(logger.warnings[0]).toContain("connection refused");
    expect(cache.isDirty()).toBe(true);
  });

  it("a hanging redis falls back to mongo after the timeout and logs once", async () => {
    await resetUsers(standardUsers());
    const mongo = await mongoLeaderboard(hexId(2));
    const logger = fakeLogger();
    const cache = makeCache(hangingRedisClient(), {
      initiallyDirty: false,
      logger,
      timeoutMs: 30
    });
    setLeaderboardCache(cache);
    const started = Date.now();
    expect(JSON.stringify(await leaderboardData(hexId(2)))).toBe(JSON.stringify(mongo));
    expect(JSON.stringify(await leaderboardData(hexId(2)))).toBe(JSON.stringify(mongo));
    expect(Date.now() - started).toBeLessThan(2000);
    expect(logger.warnings).toHaveLength(1);
    expect(logger.warnings[0]).toContain("timed out");
    expect(cache.isDirty()).toBe(true);
  });

  it("no redis client is a silent null path and leaderboard reads use mongo", async () => {
    const docs = await resetUsers(standardUsers());
    const logger = fakeLogger();
    const cache = createLeaderboardCache({ getClients: () => null, logger });
    await expect(cache.read(hexId(1), 50)).resolves.toBeNull();
    await expect(cache.rebuild()).resolves.toBe(false);
    await expect(cache.rebuildWhenReady(50)).resolves.toBe(false);
    await expect(cache.update(docs[0])).resolves.toBe(false);
    expect(logger.warnings).toHaveLength(0);
    setLeaderboardCache(cache);
    const viaFallback = await leaderboardData(hexId(1));
    expect(viaFallback.leaderboard.map((row) => row.name)).toEqual([
      "Alpha Fan",
      "Bravo Fan",
      "Charlie Fan",
      "Delta Fan"
    ]);
    expect(viaFallback.me).toEqual({ rank: 1, points: 30, movement: 1 });
    const throwing = createLeaderboardCache({
      getClients: () => {
        throw new Error("no clients here");
      },
      logger
    });
    await expect(throwing.read(hexId(1), 50)).resolves.toBeNull();
    await expect(throwing.update(docs[0])).resolves.toBe(false);
    expect(logger.warnings).toHaveLength(0);
  });

  it("a not-ready client is never called and reads fall back silently", async () => {
    const docs = await resetUsers(standardUsers());
    const client = failingRedisClient("must not be called");
    client.status = "connecting";
    const logger = fakeLogger();
    const cache = makeCache(client, { initiallyDirty: false, logger });
    await expect(cache.read(hexId(1), 50)).resolves.toBeNull();
    await expect(cache.update(docs[0])).resolves.toBe(false);
    await expect(cache.rebuild()).resolves.toBe(false);
    expect(client.calls).toHaveLength(0);
    expect(logger.warnings).toHaveLength(0);
    expect(cache.isDirty()).toBe(true);
  });

  it("update writes the new total and the next read reflects the rank change", async () => {
    const docs = await resetUsers(standardUsers());
    const client = fakeRedisClient();
    await populateFake(client, docs);
    const cache = makeCache(client, { initiallyDirty: false });
    await User.updateOne({ _id: docs[2]._id }, { $set: { totalPoints: 45 } });
    const updated = await User.findById(docs[2]._id).lean();
    await expect(cache.update(updated)).resolves.toBe(true);
    expect(client.store.get(LEADERBOARD_CACHE_KEY).get(leaderboardCacheMember(updated))).toBe(45);
    const result = await cache.read(hexId(3), 50);
    expect(result.leaderboard[0].name).toBe("Charlie Fan");
    expect(result.leaderboard[0].points).toBe(45);
    expect(result.me).toEqual({ rank: 1, points: 45, movement: 0 });
    await expect(cache.update(null)).resolves.toBe(false);
    await expect(cache.update({})).resolves.toBe(false);
  });

  it("rejects a non-positive timeout", () => {
    expect(() => createLeaderboardCache({ timeoutMs: 0 })).toThrow();
    expect(() => createLeaderboardCache({ timeoutMs: -5 })).toThrow();
  });

  it("signup still succeeds when the cache update fails", async () => {
    await resetUsers(standardUsers());
    const logger = fakeLogger();
    setLeaderboardCache(makeCache(failingRedisClient(), { logger }));
    const fan = await signup("Cache Down Fan");
    expect(fan.user.name).toBe("Cache Down Fan");
    expect(await User.countDocuments()).toBe(5);
    expect(logger.warnings).toHaveLength(1);
  });

  it("scoring still awards points when the cache update fails", async () => {
    const docs = await resetUsers(standardUsers());
    await seedScorableOver(docs[3]._id);
    const logger = fakeLogger();
    setLeaderboardCache(makeCache(failingRedisClient(), { initiallyDirty: false, logger }));
    const result = await scoreOver("demo", 1, 1, 1);
    expect(result).toEqual({ runs: 4, bucket: "0-5", scored: 1 });
    const scorer = await User.findById(docs[3]._id).lean();
    expect(scorer.totalPoints).toBe(10);
    const board = await leaderboardData(hexId(4));
    expect(board.me.points).toBe(10);
    expect(logger.warnings).toHaveLength(1);
  });
});

describe.skipIf(!process.env.REDIS_URL)("leaderboard cache redis integration", () => {
  async function cleanLeaderboardKeys() {
    const clients = getRedis();
    if (!clients) return;
    await clients.command.del(LEADERBOARD_CACHE_KEY);
    const tempKeys = await clients.command.keys(`${LEADERBOARD_CACHE_KEY}:rebuild:*`);
    if (tempKeys.length > 0) await clients.command.del(...tempKeys);
  }

  beforeAll(async () => {
    const clients = initRedis({ url: process.env.REDIS_URL });
    expect(clients).not.toBeNull();
    expect(await waitFor(() => isRedisReady())).toBe(true);
    await cleanLeaderboardKeys();
  }, 30000);

  beforeEach(async () => {
    setLeaderboardCache();
    await cleanLeaderboardKeys();
  });

  afterEach(async () => {
    setLeaderboardCache();
    await cleanLeaderboardKeys();
  });

  afterAll(async () => {
    await cleanLeaderboardKeys();
    setLeaderboardCache();
    await closeRedis();
  }, 30000);

  it("rebuild from mongo equals the mongo leaderboard", async () => {
    const docs = await resetUsers(standardUsers());
    const mongo = await mongoLeaderboard(hexId(4));
    setLeaderboardCache();
    await expect(rebuildLeaderboardCache()).resolves.toBe(true);
    const command = getRedis().command;
    expect(await command.zcard(LEADERBOARD_CACHE_KEY)).toBe(docs.length);
    const rows = await command.zrevrange(LEADERBOARD_CACHE_KEY, 0, -1, "WITHSCORES");
    const ids = [];
    const scores = [];
    for (let i = 0; i < rows.length; i += 2) {
      ids.push(parseLeaderboardCacheMember(rows[i]));
      scores.push(Number(rows[i + 1]));
    }
    expect(ids).toEqual([hexId(1), hexId(2), hexId(3), hexId(4)]);
    expect(scores).toEqual([30, 30, 10, 0]);
    expect(JSON.stringify(await cachedLeaderboard(hexId(4), 50))).toBe(JSON.stringify(mongo));
    expect(JSON.stringify(await leaderboardData(hexId(4)))).toBe(JSON.stringify(mongo));
  });

  it("rebuildWhenReady populates the cache like the boot path", async () => {
    const docs = await resetUsers(standardUsers());
    const mongo = await mongoLeaderboard(null);
    setLeaderboardCache();
    await expect(rebuildLeaderboardCacheWhenReady()).resolves.toBe(true);
    expect(await getRedis().command.zcard(LEADERBOARD_CACHE_KEY)).toBe(docs.length);
    expect(JSON.stringify(await leaderboardData(null))).toBe(JSON.stringify(mongo));
  });

  it("tie ordering is exact: points desc, createdAt asc, same-ms id asc", async () => {
    const docs = [
      userDoc({ id: hexId(13), name: "Tie Third", points: 50, createdAtMs: BASE_CREATED_AT }),
      userDoc({ id: hexId(17), name: "Low Fan", points: 0, createdAtMs: BASE_CREATED_AT - 5000 }),
      userDoc({ id: hexId(11), name: "Tie First", points: 50, createdAtMs: BASE_CREATED_AT }),
      userDoc({ id: hexId(15), name: "Later Fan", points: 50, createdAtMs: BASE_CREATED_AT + 1000 }),
      userDoc({ id: hexId(16), name: "High Fan", points: 60, createdAtMs: BASE_CREATED_AT + 2000 }),
      userDoc({ id: hexId(12), name: "Tie Second", points: 50, createdAtMs: BASE_CREATED_AT }),
      userDoc({ id: hexId(14), name: "Earlier Fan", points: 50, createdAtMs: BASE_CREATED_AT - 1000 })
    ];
    await resetUsers(docs);
    await expect(rebuildLeaderboardCache()).resolves.toBe(true);
    const members = await getRedis().command.zrevrange(LEADERBOARD_CACHE_KEY, 0, -1);
    expect(members.map((member) => parseLeaderboardCacheMember(member))).toEqual([
      hexId(16),
      hexId(14),
      hexId(11),
      hexId(12),
      hexId(13),
      hexId(15),
      hexId(17)
    ]);
    const board = await cachedLeaderboard(hexId(13), 50);
    expect(board.leaderboard.map((row) => row.name)).toEqual([
      "High Fan",
      "Earlier Fan",
      "Tie First",
      "Tie Second",
      "Tie Third",
      "Later Fan",
      "Low Fan"
    ]);
    expect(board.me).toEqual({ rank: 5, points: 50, movement: 0 });
  });

  it("scoring an over updates the cache score and the cached read", async () => {
    const docs = await resetUsers(standardUsers());
    await expect(rebuildLeaderboardCache()).resolves.toBe(true);
    await seedScorableOver(docs[3]._id);
    const result = await scoreOver("demo", 1, 1, 1);
    expect(result).toEqual({ runs: 4, bucket: "0-5", scored: 1 });
    const scorer = await User.findById(docs[3]._id).lean();
    expect(scorer.totalPoints).toBe(10);
    const command = getRedis().command;
    expect(await command.zscore(LEADERBOARD_CACHE_KEY, leaderboardCacheMember(scorer))).toBe("10");
    const board = await leaderboardData(hexId(4));
    const mongo = await mongoLeaderboard(hexId(4));
    expect(JSON.stringify(board)).toBe(JSON.stringify(mongo));
    expect(board.me.points).toBe(10);
    expect(board.leaderboard.find((row) => row.userId === hexId(4)).points).toBe(10);
  });

  it("wiping the cache key makes the next read rebuild equal to mongo", async () => {
    const docs = await resetUsers(standardUsers());
    const mongo = await mongoLeaderboard(hexId(2));
    setLeaderboardCache();
    await expect(rebuildLeaderboardCache()).resolves.toBe(true);
    const command = getRedis().command;
    expect(await command.zcard(LEADERBOARD_CACHE_KEY)).toBe(docs.length);
    await command.del(LEADERBOARD_CACHE_KEY);
    expect(await command.exists(LEADERBOARD_CACHE_KEY)).toBe(0);
    const board = await leaderboardData(hexId(2));
    expect(JSON.stringify(board)).toBe(JSON.stringify(mongo));
    expect(await command.zcard(LEADERBOARD_CACHE_KEY)).toBe(docs.length);
    const members = await command.zrevrange(LEADERBOARD_CACHE_KEY, 0, -1);
    expect(members.map((member) => parseLeaderboardCacheMember(member))).toEqual([
      hexId(1),
      hexId(2),
      hexId(3),
      hexId(4)
    ]);
  });

  it("signup adds the new fan to the cache", async () => {
    const docs = await resetUsers(standardUsers());
    await expect(rebuildLeaderboardCache()).resolves.toBe(true);
    const command = getRedis().command;
    expect(await command.zcard(LEADERBOARD_CACHE_KEY)).toBe(docs.length);
    const fan = await signup("Redis Signup Fan");
    expect(await command.zcard(LEADERBOARD_CACHE_KEY)).toBe(docs.length + 1);
    const created = await User.findOne({ email: fan.email }).lean();
    expect(created).not.toBeNull();
    expect(await command.zscore(LEADERBOARD_CACHE_KEY, leaderboardCacheMember(created))).toBe("0");
    const board = await leaderboardData(created._id.toString());
    const mongo = await mongoLeaderboard(created._id.toString());
    expect(JSON.stringify(board)).toBe(JSON.stringify(mongo));
    expect(board.leaderboard.some((row) => row.name === "Redis Signup Fan")).toBe(true);
    expect(board.me.points).toBe(0);
  });
});
