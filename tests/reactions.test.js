import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createApp } from "../server/src/app.js";
import { connectDb, disconnectDb } from "../server/src/db.js";
import { seedUsers } from "../server/src/seed.js";
import { ensureDemoMatch } from "../server/src/engine/simulator.js";
import { Ball, ChatMessage, Counter, Match, Prediction, User } from "../server/src/models.js";
import { closeRedis, getRedis, initRedis, isRedisReady } from "../server/src/redis.js";
import { setReactionRateLimiter } from "../server/src/rate-limit.js";
import {
  REACTION_KINDS,
  createReactionsService,
  emptyReactionCounts,
  reactionKey,
  reactionScope,
  reactionTotal,
  resetReactionCounts
} from "../server/src/services/reactions.js";

const app = createApp();
const runId = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
let signupCounter = 0;
let redisStarted = false;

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

async function freshFan() {
  signupCounter += 1;
  const res = await request(app)
    .post("/api/auth/signup")
    .send({
      name: `Reaction Fan ${signupCounter}`,
      email: `reactions-${runId}-${signupCounter}@example.com`,
      password: "password123"
    });
  expect(res.status).toBe(201);
  return { token: res.body.token, user: res.body.user };
}

function postReaction(token, kind, matchId = "demo") {
  const req = request(app).post(`/api/matches/${matchId}/reactions`);
  if (token) req.set("Authorization", `Bearer ${token}`);
  return req.send(kind === undefined ? {} : { kind });
}

async function getReactions(matchId = "demo") {
  const res = await request(app).get(`/api/matches/${matchId}/reactions`);
  expect(res.status).toBe(200);
  return res.body;
}

async function setMatchState({ innings = 1, legalBalls = 0, status = "live" } = {}) {
  await Match.updateOne(
    { _id: "demo" },
    {
      $set: {
        matchNumber: 1,
        status,
        "innings.number": innings,
        "innings.legalBalls": legalBalls
      }
    }
  );
}

async function resetDemoScopes() {
  for (const innings of [1, 2]) {
    for (const over of [1, 2, 3, 20]) {
      await resetReactionCounts({ matchId: "demo", matchNumber: 1, innings, over });
    }
  }
}

function fakeClockAndTimers(start = 1000000) {
  let value = start;
  let nextId = 1;
  const timers = new Map();
  return {
    now: () => value,
    setTimeout(fn, delay) {
      const id = nextId;
      nextId += 1;
      timers.set(id, { fn, at: value + delay, delay });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    advance(ms) {
      value += ms;
      for (const [id, timer] of [...timers]) {
        if (timer.at <= value) {
          timers.delete(id);
          timer.fn();
        }
      }
      return value;
    },
    pendingDelays() {
      return [...timers.values()].map((timer) => timer.delay);
    }
  };
}

function memoryService(overrides = {}) {
  return createReactionsService({
    getClients: () => null,
    publish: () => {},
    ...overrides
  });
}

beforeAll(async () => {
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
  if (process.env.REDIS_URL) {
    const clients = initRedis({ url: process.env.REDIS_URL });
    expect(clients).not.toBeNull();
    expect(await waitFor(() => isRedisReady())).toBe(true);
    redisStarted = true;
  }
  await resetDemoScopes();
}, 180000);

beforeEach(async () => {
  setReactionRateLimiter();
  await setMatchState();
  await resetDemoScopes();
});

afterAll(async () => {
  await resetDemoScopes();
  if (redisStarted) await closeRedis();
  await disconnectDb();
}, 60000);

describe("A11 reactions API auth and validation", () => {
  it("rejects unauthenticated and bad-token posts with 401", async () => {
    const noToken = await postReaction(null, "clap");
    expect(noToken.status).toBe(401);
    expect(noToken.body.error.code).toBe("UNAUTHORIZED");
    const badToken = await postReaction("not-a-real-token", "clap");
    expect(badToken.status).toBe(401);
    expect(badToken.body.error.code).toBe("UNAUTHORIZED");
    const body = await getReactions();
    expect(body.total).toBe(0);
  });

  it("returns 404 MATCH_NOT_FOUND for unknown matches on POST and GET", async () => {
    const fan = await freshFan();
    const post = await postReaction(fan.token, "clap", "unknown-match");
    expect(post.status).toBe(404);
    expect(post.body).toEqual({
      error: { code: "MATCH_NOT_FOUND", message: "Match not found" }
    });
    const get = await request(app).get("/api/matches/unknown-match/reactions");
    expect(get.status).toBe(404);
    expect(get.body.error.code).toBe("MATCH_NOT_FOUND");
    const unauthenticated = await postReaction(null, "clap", "unknown-match");
    expect(unauthenticated.status).toBe(401);
  });

  it("rejects invalid kinds with 422 and counts nothing", async () => {
    const fan = await freshFan();
    for (const kind of ["party", "CLAP", "", 42, null]) {
      const res = await request(app)
        .post("/api/matches/demo/reactions")
        .set("Authorization", `Bearer ${fan.token}`)
        .send({ kind });
      expect(res.status, String(kind)).toBe(422);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
      expect(res.body.error.message).toBe(
        "kind must be one of: clap, fire, shock, heart"
      );
    }
    const missing = await postReaction(fan.token, undefined);
    expect(missing.status).toBe(422);
    const body = await getReactions();
    expect(body.counts).toEqual({ clap: 0, fire: 0, shock: 0, heart: 0 });
    expect(body.total).toBe(0);
  });
});

describe("A11 reactions API counts", () => {
  it("serves public GET with exact shape and zero counts for a fresh over", async () => {
    const res = await request(app).get("/api/matches/demo/reactions");
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual([
      "counts",
      "innings",
      "matchId",
      "matchNumber",
      "over",
      "total"
    ]);
    expect(res.body).toEqual({
      matchId: "demo",
      matchNumber: 1,
      innings: 1,
      over: 1,
      counts: { clap: 0, fire: 0, shock: 0, heart: 0 },
      total: 0
    });
  });

  it("increments each kind once and echoes kind with exact POST shape", async () => {
    const fan = await freshFan();
    const expected = { clap: 0, fire: 0, shock: 0, heart: 0 };
    for (const kind of REACTION_KINDS) {
      const res = await postReaction(fan.token, kind);
      expect(res.status).toBe(200);
      expected[kind] += 1;
      expect(Object.keys(res.body).sort()).toEqual([
        "counts",
        "innings",
        "kind",
        "matchId",
        "matchNumber",
        "over",
        "total"
      ]);
      expect(res.body).toEqual({
        matchId: "demo",
        matchNumber: 1,
        innings: 1,
        over: 1,
        counts: { ...expected },
        total: reactionTotal(expected),
        kind
      });
    }
    const body = await getReactions();
    expect(body.counts).toEqual({ clap: 1, fire: 1, shock: 1, heart: 1 });
    expect(body.total).toBe(4);
    expect(body).not.toHaveProperty("kind");
  });

  it("keeps counts exact under 10 concurrent mixed posts", async () => {
    const fan = await freshFan();
    const kinds = [
      "clap", "fire", "clap", "shock", "clap",
      "heart", "fire", "clap", "shock", "fire"
    ];
    const responses = await Promise.all(kinds.map((kind) => postReaction(fan.token, kind)));
    for (const res of responses) expect(res.status).toBe(200);
    const totals = responses.map((res) => res.body.total).sort((a, b) => a - b);
    expect(totals).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const body = await getReactions();
    expect(body.counts).toEqual({ clap: 4, fire: 3, shock: 2, heart: 1 });
    expect(body.total).toBe(10);
  });

  it("rate limits the 11th reaction in 10 seconds with 429 and Retry-After", async () => {
    const fan = await freshFan();
    for (let i = 1; i <= 10; i += 1) {
      const res = await postReaction(fan.token, "clap");
      expect(res.status, `post ${i}`).toBe(200);
      expect(res.body.total).toBe(i);
    }
    const eleventh = await postReaction(fan.token, "clap");
    expect(eleventh.status).toBe(429);
    expect(eleventh.body.error.code).toBe("RATE_LIMITED");
    const retryAfter = Number(eleventh.headers["retry-after"]);
    expect(Number.isInteger(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(10);
    expect(eleventh.body.error.message).toContain(`Try again in ${retryAfter} seconds`);
    const body = await getReactions();
    expect(body.counts.clap).toBe(10);
    expect(body.total).toBe(10);

    const otherFan = await freshFan();
    const other = await postReaction(otherFan.token, "heart");
    expect(other.status).toBe(200);
    expect(other.body.total).toBe(11);
  });
});

describe("A11 reaction scope derivation", () => {
  it("derives over from legal balls at every boundary, capped at 20", () => {
    const scopeAt = (legalBalls, innings = 1) =>
      reactionScope({
        _id: "demo",
        matchNumber: 3,
        innings: { number: innings, legalBalls }
      });
    expect(scopeAt(0)).toEqual({ matchId: "demo", matchNumber: 3, innings: 1, over: 1 });
    expect(scopeAt(5).over).toBe(1);
    expect(scopeAt(6).over).toBe(2);
    expect(scopeAt(11).over).toBe(2);
    expect(scopeAt(12).over).toBe(3);
    expect(scopeAt(113).over).toBe(19);
    expect(scopeAt(114).over).toBe(20);
    expect(scopeAt(119).over).toBe(20);
    expect(scopeAt(120).over).toBe(20);
    expect(scopeAt(120, 2)).toEqual({
      matchId: "demo",
      matchNumber: 3,
      innings: 2,
      over: 20
    });
    expect(scopeAt(undefined).over).toBe(1);
    expect(reactionKey(scopeAt(6))).toBe("krikbuzz:reactions:demo:3:1:2");
    expect(REACTION_KINDS).toEqual(["clap", "fire", "shock", "heart"]);
    expect(emptyReactionCounts()).toEqual({ clap: 0, fire: 0, shock: 0, heart: 0 });
    expect(reactionTotal({ clap: 2, fire: 3, shock: 4, heart: 5 })).toBe(14);
  });

  it("starts fresh counts for a new over and a new innings", async () => {
    const fan = await freshFan();
    await setMatchState({ legalBalls: 5 });
    const firstOver = await postReaction(fan.token, "clap");
    expect(firstOver.body.over).toBe(1);
    expect(firstOver.body.counts).toEqual({ clap: 1, fire: 0, shock: 0, heart: 0 });

    await setMatchState({ legalBalls: 6 });
    const freshOver = await getReactions();
    expect(freshOver.over).toBe(2);
    expect(freshOver.total).toBe(0);
    const secondOver = await postReaction(fan.token, "fire");
    expect(secondOver.body.counts).toEqual({ clap: 0, fire: 1, shock: 0, heart: 0 });

    await setMatchState({ legalBalls: 11 });
    const sameOver = await getReactions();
    expect(sameOver.over).toBe(2);
    expect(sameOver.counts.fire).toBe(1);

    await setMatchState({ innings: 2, legalBalls: 0 });
    const secondInnings = await getReactions();
    expect(secondInnings.innings).toBe(2);
    expect(secondInnings.over).toBe(1);
    expect(secondInnings.total).toBe(0);
    const inningsPost = await postReaction(fan.token, "clap");
    expect(inningsPost.body.counts.clap).toBe(1);
    expect(inningsPost.body.total).toBe(1);
  });

  it("caps the scope at over 20 at innings break and after completion", async () => {
    const fan = await freshFan();
    await setMatchState({ innings: 1, legalBalls: 120, status: "innings_break" });
    const breakPost = await postReaction(fan.token, "heart");
    expect(breakPost.status).toBe(200);
    expect(breakPost.body).toMatchObject({ innings: 1, over: 20, total: 1 });
    expect(breakPost.body.counts.heart).toBe(1);

    await setMatchState({ innings: 1, legalBalls: 114, status: "innings_break" });
    const sameScope = await getReactions();
    expect(sameScope.over).toBe(20);
    expect(sameScope.counts.heart).toBe(1);

    await setMatchState({ innings: 2, legalBalls: 120, status: "completed" });
    const completed = await getReactions();
    expect(completed).toMatchObject({ innings: 2, over: 20, total: 0 });
    const completedPost = await postReaction(fan.token, "shock");
    expect(completedPost.body).toMatchObject({ innings: 2, over: 20, total: 1 });
    expect(completedPost.body.counts.shock).toBe(1);
  });
});

describe("A11 broadcast throttle", () => {
  it("publishes immediately, collapses inside the window, and flushes trailing counts", async () => {
    const clock = fakeClockAndTimers();
    const publish = vi.fn();
    const service = memoryService({
      publish,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      broadcastIntervalMs: 1000
    });
    const scope = { matchId: "throttle-match", matchNumber: 1, innings: 1, over: 4 };

    await service.increment(scope, "clap");
    expect(publish).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledWith("throttle-match", {
      type: "reactions",
      matchId: "throttle-match",
      matchNumber: 1,
      innings: 1,
      over: 4,
      counts: { clap: 1, fire: 0, shock: 0, heart: 0 },
      total: 1
    });
    expect(Object.keys(publish.mock.calls[0][1]).sort()).toEqual([
      "counts",
      "innings",
      "matchId",
      "matchNumber",
      "over",
      "total",
      "type"
    ]);

    clock.advance(100);
    await service.increment(scope, "fire");
    clock.advance(100);
    await service.increment(scope, "fire");
    expect(publish).toHaveBeenCalledTimes(1);
    expect(clock.pendingDelays()).toEqual([900]);
    expect(publish.mock.calls[0][1].counts).toEqual({
      clap: 1,
      fire: 0,
      shock: 0,
      heart: 0
    });

    clock.advance(799);
    expect(publish).toHaveBeenCalledTimes(1);
    clock.advance(1);
    expect(publish).toHaveBeenCalledTimes(2);
    expect(publish.mock.calls[1][1]).toEqual({
      type: "reactions",
      matchId: "throttle-match",
      matchNumber: 1,
      innings: 1,
      over: 4,
      counts: { clap: 1, fire: 2, shock: 0, heart: 0 },
      total: 3
    });

    clock.advance(1000);
    await service.increment(scope, "heart");
    expect(publish).toHaveBeenCalledTimes(3);
    expect(publish.mock.calls[2][1].counts).toEqual({
      clap: 1,
      fire: 2,
      shock: 0,
      heart: 1
    });
    expect(publish.mock.calls[2][1].total).toBe(4);
    service.close();
  });

  it("throttles per match and flushBroadcasts forces the trailing send", async () => {
    const clock = fakeClockAndTimers();
    const publish = vi.fn();
    const service = memoryService({
      publish,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      broadcastIntervalMs: 1000
    });
    const scopeA = { matchId: "match-a", matchNumber: 1, innings: 1, over: 1 };
    const scopeB = { matchId: "match-b", matchNumber: 1, innings: 1, over: 1 };

    await service.increment(scopeA, "clap");
    clock.advance(100);
    await service.increment(scopeB, "heart");
    expect(publish).toHaveBeenCalledTimes(2);
    expect(publish.mock.calls[1][0]).toBe("match-b");

    await service.increment(scopeA, "clap");
    expect(publish).toHaveBeenCalledTimes(2);
    expect(service.flushBroadcasts()).toBe(1);
    expect(publish).toHaveBeenCalledTimes(3);
    expect(publish.mock.calls[2][1].counts.clap).toBe(2);
    expect(service.flushBroadcasts()).toBe(0);
    clock.advance(5000);
    expect(publish).toHaveBeenCalledTimes(3);
    service.close();
  });

  it("reset clears counts and drops the pending broadcast", async () => {
    const clock = fakeClockAndTimers();
    const publish = vi.fn();
    const service = memoryService({
      publish,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      broadcastIntervalMs: 1000
    });
    const scope = { matchId: "reset-match", matchNumber: 2, innings: 2, over: 9 };
    await service.increment(scope, "shock");
    clock.advance(100);
    await service.increment(scope, "shock");
    expect(publish).toHaveBeenCalledTimes(1);
    await service.reset(scope);
    expect(await service.counts(scope)).toEqual(emptyReactionCounts());
    clock.advance(5000);
    expect(publish).toHaveBeenCalledTimes(1);
    const after = await service.increment(scope, "clap");
    expect(after).toEqual({ clap: 1, fire: 0, shock: 0, heart: 0 });
    expect(publish).toHaveBeenCalledTimes(2);
    service.close();
  });
});

describe("A11 reactions service fallback", () => {
  it("rejects invalid kinds at the service layer", async () => {
    const service = memoryService();
    const scope = { matchId: "svc-match", matchNumber: 1, innings: 1, over: 1 };
    await expect(service.increment(scope, "party")).rejects.toThrow(
      "Invalid reaction kind: party"
    );
    expect(await service.counts(scope)).toEqual(emptyReactionCounts());
    service.close();
  });

  it("falls back to memory counts when Redis errors, warning once", async () => {
    const warnings = [];
    const failingClient = {
      status: "ready",
      eval: async () => {
        throw new Error("redis down");
      },
      hgetall: async () => {
        throw new Error("redis down");
      },
      del: async () => {
        throw new Error("redis down");
      }
    };
    const service = createReactionsService({
      getClients: () => ({ command: failingClient }),
      publish: () => {},
      logger: { warn: (message) => warnings.push(String(message)) }
    });
    const scope = { matchId: "fallback-match", matchNumber: 1, innings: 1, over: 2 };
    expect(await service.increment(scope, "fire")).toEqual({
      clap: 0,
      fire: 1,
      shock: 0,
      heart: 0
    });
    expect(await service.increment(scope, "fire")).toEqual({
      clap: 0,
      fire: 2,
      shock: 0,
      heart: 0
    });
    expect(await service.counts(scope)).toEqual({
      clap: 0,
      fire: 2,
      shock: 0,
      heart: 0
    });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("using in-memory counts");
    service.close();
  });
});

describe.skipIf(!process.env.REDIS_URL)("A11 reactions redis integration", () => {
  it("keeps exact counts in the Redis hash under concurrent increments", async () => {
    const scope = {
      matchId: `reactions-test-${runId}`,
      matchNumber: 7,
      innings: 2,
      over: 13
    };
    const service = createReactionsService({ publish: () => {} });
    const key = reactionKey(scope);
    expect(key).toBe(`krikbuzz:reactions:reactions-test-${runId}:7:2:13`);
    try {
      await service.reset(scope);
      const kinds = [
        ...Array(8).fill("clap"),
        ...Array(6).fill("fire"),
        ...Array(4).fill("shock"),
        ...Array(2).fill("heart")
      ];
      const results = await Promise.all(kinds.map((kind) => service.increment(scope, kind)));
      const totals = results.map((counts) => reactionTotal(counts)).sort((a, b) => a - b);
      expect(totals).toEqual(Array.from({ length: 20 }, (_, index) => index + 1));
      expect(await service.counts(scope)).toEqual({
        clap: 8,
        fire: 6,
        shock: 4,
        heart: 2
      });
      const command = getRedis().command;
      expect(await command.hgetall(key)).toEqual({
        clap: "8",
        fire: "6",
        shock: "4",
        heart: "2"
      });
      const pttl = await command.pttl(key);
      expect(pttl).toBeGreaterThan(0);
      expect(pttl).toBeLessThanOrEqual(7 * 24 * 60 * 60 * 1000);
      await service.reset(scope);
      expect(await service.counts(scope)).toEqual(emptyReactionCounts());
      expect(await command.hgetall(key)).toEqual({});
    } finally {
      await service.reset(scope);
      service.close();
    }
  });
});
