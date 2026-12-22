import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { connectDb, disconnectDb } from "../server/src/db.js";
import {
  createLeaderElection,
  createMemoryLeaderStore,
  createRedisLeaderStore,
  LEADER_KEY,
  pausedKey,
  setLeaderElection,
  stopLeaderElection
} from "../server/src/engine/leader.js";
import {
  ensureDemoMatch,
  isSimulatorPaused,
  refreshSimulatorPaused,
  requestSimulatorTick,
  setSimulatorPaused,
  startSimulator,
  stopSimulator
} from "../server/src/engine/simulator.js";
import { Ball, Counter, Match, Prediction } from "../server/src/models.js";
import { closeRedis, initRedis, isRedisReady } from "../server/src/redis.js";

const elections = [];
const silentLogger = { log: () => {}, warn: () => {}, error: () => {} };

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(condition, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (!condition() && Date.now() < deadline) {
    await sleep(5);
  }
  return condition();
}

async function waitForAsync(condition, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await condition()) return true;
    await sleep(10);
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

function makeElection(store, instanceId, options = {}) {
  const election = createLeaderElection({
    store,
    instanceId,
    ttlMs: 300,
    heartbeatMs: 40,
    safetyMarginMs: 50,
    logger: silentLogger,
    ...options
  });
  elections.push(election);
  return election;
}

async function resetMatchState() {
  stopSimulator();
  await requestSimulatorTick();
  await Promise.all([
    Match.deleteMany({}),
    Ball.deleteMany({}),
    Counter.deleteMany({}),
    Prediction.deleteMany({})
  ]);
  const match = await ensureDemoMatch();
  expect(match.currentSeq).toBe(0);
  expect(await Ball.countDocuments({ matchId: "demo" })).toBe(0);
}

beforeAll(async () => {
  await connectDb(process.env.TEST_MONGODB_URI || "");
  await Promise.all([
    Match.deleteMany({}),
    Ball.deleteMany({}),
    Counter.deleteMany({}),
    Prediction.deleteMany({})
  ]);
}, 180000);

afterAll(async () => {
  await disconnectDb();
}, 60000);

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(async () => {
  stopSimulator();
  await requestSimulatorTick();
  await stopLeaderElection();
  while (elections.length > 0) {
    await elections.pop().stop();
  }
  await setSimulatorPaused(false);
  await closeRedis();
  vi.restoreAllMocks();
});

describe("leader election on a shared memory store", () => {
  it("elects exactly one leader of two contenders", async () => {
    const store = createMemoryLeaderStore();
    const a = makeElection(store, "instance-a");
    const b = makeElection(store, "instance-b");
    expect(a.isLeader()).toBe(false);
    expect(b.isLeader()).toBe(false);
    await Promise.all([a.start(), b.start()]);
    expect([a.isLeader(), b.isLeader()].filter(Boolean)).toHaveLength(1);
    const leader = a.isLeader() ? a : b;
    const follower = a.isLeader() ? b : a;
    expect(follower.isLeader()).toBe(false);
    expect(LEADER_KEY).toBe("krikbuzz:leader");
    expect(await store.get(LEADER_KEY)).toBe(leader.instanceId);
  });

  it("renews across multiple heartbeats and the follower never steals", async () => {
    const store = createMemoryLeaderStore();
    const renewSpy = vi.spyOn(store, "renew");
    const a = makeElection(store, "instance-a", { ttlMs: 220, heartbeatMs: 40, safetyMarginMs: 40 });
    const b = makeElection(store, "instance-b", { ttlMs: 220, heartbeatMs: 40, safetyMarginMs: 40 });
    const startedAt = Date.now();
    await a.start();
    await b.start();
    expect(a.isLeader()).toBe(true);
    expect(b.isLeader()).toBe(false);
    expect(await waitFor(() => renewSpy.mock.calls.length >= 7, 3000)).toBe(true);
    expect(Date.now() - startedAt).toBeGreaterThan(220);
    expect(a.isLeader()).toBe(true);
    expect(b.isLeader()).toBe(false);
    expect(await store.get(LEADER_KEY)).toBe("instance-a");
    await sleep(120);
    expect(a.isLeader()).toBe(true);
    expect(b.isLeader()).toBe(false);
    expect(await store.get(LEADER_KEY)).toBe("instance-a");
  });

  it("releases on graceful stop and the follower takes over within heartbeats", async () => {
    const store = createMemoryLeaderStore();
    const a = makeElection(store, "instance-a", { heartbeatMs: 30 });
    const b = makeElection(store, "instance-b", { heartbeatMs: 30 });
    await a.start();
    await b.start();
    expect(a.isLeader()).toBe(true);
    expect(b.isLeader()).toBe(false);
    await expect(a.stop()).resolves.toBe(true);
    expect(a.isLeader()).toBe(false);
    expect(await waitFor(() => b.isLeader(), 1500)).toBe(true);
    expect(await store.get(LEADER_KEY)).toBe("instance-b");
    await expect(a.stop()).resolves.toBe(false);
    expect(b.isLeader()).toBe(true);
  });

  it("lets the follower acquire only after a dead leader lock expires", async () => {
    const clock = fakeClock();
    const store = createMemoryLeaderStore({ now: clock.now });
    const deadStore = { ...store, renew: () => new Promise(() => {}) };
    const a = makeElection(deadStore, "instance-a", { heartbeatMs: 25, now: clock.now });
    const b = makeElection(store, "instance-b", { heartbeatMs: 25, now: clock.now });
    await a.start();
    await b.start();
    expect(a.isLeader()).toBe(true);
    expect(b.isLeader()).toBe(false);
    clock.advance(200);
    await sleep(90);
    expect(b.isLeader()).toBe(false);
    expect(await store.get(LEADER_KEY)).toBe("instance-a");
    clock.advance(150);
    expect(a.isLeader()).toBe(false);
    expect(await waitFor(() => b.isLeader(), 1500)).toBe(true);
    expect(await store.get(LEADER_KEY)).toBe("instance-b");
  });

  it("is always leader with no store", async () => {
    const a = makeElection(null, "instance-a");
    const b = makeElection(null, "instance-b");
    expect(a.store).toBeNull();
    await expect(a.start()).resolves.toBe(true);
    await expect(b.start()).resolves.toBe(true);
    expect(a.isLeader()).toBe(true);
    expect(b.isLeader()).toBe(true);
    await sleep(80);
    expect(a.isLeader()).toBe(true);
    expect(b.isLeader()).toBe(true);
  });
});

describe("leader store ownership semantics", () => {
  it("rejects non-owner renew and release on the memory store without extending expiry", async () => {
    const clock = fakeClock();
    const store = createMemoryLeaderStore({ now: clock.now });
    await expect(store.acquire(LEADER_KEY, "owner", 300)).resolves.toBe(true);
    await expect(store.acquire(LEADER_KEY, "intruder", 300)).resolves.toBe(false);
    clock.advance(200);
    await expect(store.renew(LEADER_KEY, "intruder", 300)).resolves.toBe(false);
    await expect(store.release(LEADER_KEY, "intruder")).resolves.toBe(false);
    expect(await store.get(LEADER_KEY)).toBe("owner");
    clock.advance(101);
    expect(await store.get(LEADER_KEY)).toBeNull();
    await expect(store.acquire(LEADER_KEY, "owner", 300)).resolves.toBe(true);
    clock.advance(200);
    await expect(store.renew(LEADER_KEY, "owner", 300)).resolves.toBe(true);
    clock.advance(200);
    expect(await store.get(LEADER_KEY)).toBe("owner");
    await expect(store.release(LEADER_KEY, "owner")).resolves.toBe(true);
    expect(await store.get(LEADER_KEY)).toBeNull();
  });

  it("rejects non-owner renew and release through the redis Lua path", async () => {
    const entries = new Map();
    const evalCalls = [];
    const setCalls = [];
    const command = {
      async set(key, value, ...args) {
        setCalls.push([key, value, ...args]);
        if (args.includes("NX") && entries.has(key)) return null;
        entries.set(key, value);
        return "OK";
      },
      async get(key) {
        return entries.has(key) ? entries.get(key) : null;
      },
      async del(key) {
        return entries.delete(key) ? 1 : 0;
      },
      async eval(script, numKeys, key, value, ttl) {
        evalCalls.push({ script, numKeys, key, value, ttl });
        if (entries.get(key) !== value) return 0;
        if (script.includes("PEXPIRE")) return 1;
        if (script.includes("DEL")) {
          entries.delete(key);
          return 1;
        }
        return 0;
      }
    };
    const store = createRedisLeaderStore({ getClients: () => ({ command }) });
    await expect(store.acquire(LEADER_KEY, "owner", 5000)).resolves.toBe(true);
    expect(setCalls[0]).toEqual([LEADER_KEY, "owner", "PX", 5000, "NX"]);
    await expect(store.acquire(LEADER_KEY, "intruder", 5000)).resolves.toBe(false);
    await expect(store.renew(LEADER_KEY, "intruder", 5000)).resolves.toBe(false);
    await expect(store.release(LEADER_KEY, "intruder")).resolves.toBe(false);
    expect(await store.get(LEADER_KEY)).toBe("owner");
    await expect(store.renew(LEADER_KEY, "owner", 5000)).resolves.toBe(true);
    await expect(store.release(LEADER_KEY, "owner")).resolves.toBe(true);
    expect(await store.get(LEADER_KEY)).toBeNull();
    expect(evalCalls).toHaveLength(4);
    for (const call of evalCalls) {
      expect(call.script).toContain('redis.call("GET", KEYS[1]) == ARGV[1]');
      expect(call.numKeys).toBe(1);
      expect(call.key).toBe(LEADER_KEY);
    }
    expect(evalCalls[0].script).toContain("PEXPIRE");
    expect(evalCalls[0].value).toBe("intruder");
    expect(evalCalls[0].ttl).toBe("5000");
    expect(evalCalls[1].script).toContain("DEL");
    expect(evalCalls[1].value).toBe("intruder");
  });

  it("throws when the store is unavailable instead of reporting the lock as held", async () => {
    const memory = createMemoryLeaderStore();
    memory.setAvailable(false);
    await expect(memory.acquire(LEADER_KEY, "instance-a", 300)).rejects.toThrow(
      "Leader store unavailable"
    );
    await expect(memory.renew(LEADER_KEY, "instance-a", 300)).rejects.toThrow(
      "Leader store unavailable"
    );
    await expect(memory.get(LEADER_KEY)).rejects.toThrow("Leader store unavailable");
    memory.setAvailable(true);
    await expect(memory.acquire(LEADER_KEY, "instance-a", 300)).resolves.toBe(true);
    const redis = createRedisLeaderStore({ getClients: () => null });
    await expect(redis.acquire(LEADER_KEY, "instance-a", 300)).rejects.toThrow(
      "Redis unavailable"
    );
    await expect(redis.renew(LEADER_KEY, "instance-a", 300)).rejects.toThrow(
      "Redis unavailable"
    );
  });
});

describe("leader election during a store outage", () => {
  it("keeps belief during a short outage, steps down after belief expiry, and recovers to one leader", async () => {
    const clock = fakeClock();
    const store = createMemoryLeaderStore({ now: clock.now });
    const a = makeElection(store, "instance-a", { heartbeatMs: 25, now: clock.now });
    const b = makeElection(store, "instance-b", { heartbeatMs: 25, now: clock.now });
    await a.start();
    await b.start();
    expect(a.isLeader()).toBe(true);
    expect(b.isLeader()).toBe(false);
    store.setAvailable(false);
    clock.advance(100);
    await sleep(90);
    expect(a.isLeader()).toBe(true);
    expect(b.isLeader()).toBe(false);
    clock.advance(200);
    await sleep(90);
    expect(a.isLeader()).toBe(false);
    expect(b.isLeader()).toBe(false);
    store.setAvailable(true);
    expect(await waitFor(() => a.isLeader() !== b.isLeader(), 1500)).toBe(true);
    const leader = a.isLeader() ? a : b;
    expect(await store.get(LEADER_KEY)).toBe(leader.instanceId);
    await sleep(90);
    expect([a.isLeader(), b.isLeader()].filter(Boolean)).toHaveLength(1);
    expect(await store.get(LEADER_KEY)).toBe(leader.instanceId);
  });

  it("retains the same leader when the store recovers before belief expiry", async () => {
    const clock = fakeClock();
    const store = createMemoryLeaderStore({ now: clock.now });
    const renewSpy = vi.spyOn(store, "renew");
    const a = makeElection(store, "instance-a", { heartbeatMs: 25, now: clock.now });
    const b = makeElection(store, "instance-b", { heartbeatMs: 25, now: clock.now });
    await a.start();
    await b.start();
    expect(a.isLeader()).toBe(true);
    store.setAvailable(false);
    clock.advance(100);
    await sleep(60);
    expect(a.isLeader()).toBe(true);
    expect(b.isLeader()).toBe(false);
    const renewCallsBeforeRecovery = renewSpy.mock.calls.length;
    store.setAvailable(true);
    expect(await waitFor(() => renewSpy.mock.calls.length > renewCallsBeforeRecovery, 1500)).toBe(
      true
    );
    await sleep(15);
    clock.advance(180);
    await sleep(60);
    expect(a.isLeader()).toBe(true);
    expect(b.isLeader()).toBe(false);
    expect(await store.get(LEADER_KEY)).toBe("instance-a");
  });
});

describe("shared simulator pause", () => {
  it("writes, honours, and deletes the shared pause key across instances", async () => {
    const store = createMemoryLeaderStore();
    const a = makeElection(store, "instance-a");
    await a.start();
    setLeaderElection(a);
    expect(pausedKey()).toBe("krikbuzz:paused:demo");
    expect(pausedKey("demo")).toBe("krikbuzz:paused:demo");
    await expect(setSimulatorPaused(true)).resolves.toBe(true);
    expect(isSimulatorPaused()).toBe(true);
    expect(await store.get("krikbuzz:paused:demo")).toBe("1");
    await expect(setSimulatorPaused(false)).resolves.toBe(false);
    expect(isSimulatorPaused()).toBe(false);
    expect(await store.get("krikbuzz:paused:demo")).toBeNull();
    await store.set(pausedKey("demo"), "1");
    expect(isSimulatorPaused()).toBe(false);
    await expect(refreshSimulatorPaused()).resolves.toBe(true);
    expect(isSimulatorPaused()).toBe(true);
    await store.del(pausedKey("demo"));
    await expect(refreshSimulatorPaused()).resolves.toBe(false);
    expect(isSimulatorPaused()).toBe(false);
  });

  it("flushes a pending pause write and a pending resume after an outage", async () => {
    const store = createMemoryLeaderStore();
    const a = makeElection(store, "instance-a");
    await a.start();
    setLeaderElection(a);
    store.setAvailable(false);
    await expect(setSimulatorPaused(true)).resolves.toBe(true);
    expect(isSimulatorPaused()).toBe(true);
    await expect(refreshSimulatorPaused()).resolves.toBe(true);
    store.setAvailable(true);
    await expect(refreshSimulatorPaused()).resolves.toBe(true);
    expect(await store.get(pausedKey("demo"))).toBe("1");
    store.setAvailable(false);
    await expect(setSimulatorPaused(false)).resolves.toBe(false);
    expect(isSimulatorPaused()).toBe(false);
    await expect(refreshSimulatorPaused()).resolves.toBe(false);
    store.setAvailable(true);
    await expect(refreshSimulatorPaused()).resolves.toBe(false);
    expect(await store.get(pausedKey("demo"))).toBeNull();
  });
});

describe("simulator leader gating", () => {
  it("does not bowl as follower and bowls after takeover", async () => {
    await resetMatchState();
    const store = createMemoryLeaderStore();
    const a = makeElection(store, "instance-a", { heartbeatMs: 30 });
    const b = makeElection(store, "instance-b", { heartbeatMs: 30 });
    await a.start();
    await b.start();
    expect(a.isLeader()).toBe(true);
    expect(b.isLeader()).toBe(false);
    setLeaderElection(b);
    await startSimulator(30);
    await sleep(240);
    expect(await Ball.countDocuments({ matchId: "demo" })).toBe(0);
    const match = await Match.findById("demo").lean();
    expect(match.currentSeq).toBe(0);
    await a.stop();
    expect(await waitFor(() => b.isLeader(), 1500)).toBe(true);
    expect(
      await waitForAsync(async () => (await Ball.countDocuments({ matchId: "demo" })) >= 1, 5000)
    ).toBe(true);
    stopSimulator();
    await requestSimulatorTick();
  });

  it("bowls as leader", async () => {
    await resetMatchState();
    const store = createMemoryLeaderStore();
    const a = makeElection(store, "instance-a", { heartbeatMs: 30 });
    await a.start();
    expect(a.isLeader()).toBe(true);
    setLeaderElection(a);
    await startSimulator(40);
    expect(
      await waitForAsync(async () => (await Ball.countDocuments({ matchId: "demo" })) >= 1, 5000)
    ).toBe(true);
    stopSimulator();
    await requestSimulatorTick();
    const match = await Match.findById("demo").lean();
    expect(match.currentSeq).toBeGreaterThanOrEqual(1);
  });

  it("honours a shared pause written by another instance while ticking", async () => {
    await resetMatchState();
    const store = createMemoryLeaderStore();
    const a = makeElection(store, "instance-a", { heartbeatMs: 30 });
    await a.start();
    setLeaderElection(a);
    await store.set(pausedKey("demo"), "1");
    expect(isSimulatorPaused()).toBe(false);
    await startSimulator(30);
    await sleep(220);
    expect(isSimulatorPaused()).toBe(true);
    expect(await Ball.countDocuments({ matchId: "demo" })).toBe(0);
    await store.del(pausedKey("demo"));
    expect(
      await waitForAsync(async () => (await Ball.countDocuments({ matchId: "demo" })) >= 1, 5000)
    ).toBe(true);
    expect(isSimulatorPaused()).toBe(false);
    stopSimulator();
    await requestSimulatorTick();
  });
});

describe.skipIf(!process.env.REDIS_URL)("leader election redis integration", () => {
  it("elects one leader over real redis and hands over on graceful stop", async () => {
    const clients = initRedis({ url: process.env.REDIS_URL });
    expect(clients).not.toBeNull();
    const key = `krikbuzz:leader:test:${Date.now()}:${Math.random().toString(36).slice(2)}`;
    try {
      expect(await waitFor(() => isRedisReady(), 10000)).toBe(true);
      const store = createRedisLeaderStore();
      const a = makeElection(store, "instance-redis-a", {
        key,
        ttlMs: 900,
        heartbeatMs: 200,
        safetyMarginMs: 150
      });
      const b = makeElection(store, "instance-redis-b", {
        key,
        ttlMs: 900,
        heartbeatMs: 200,
        safetyMarginMs: 150
      });
      await a.start();
      await b.start();
      expect(a.isLeader()).toBe(true);
      expect(b.isLeader()).toBe(false);
      await expect(store.renew(key, "intruder", 900)).resolves.toBe(false);
      await expect(store.release(key, "intruder")).resolves.toBe(false);
      expect(await store.get(key)).toBe("instance-redis-a");
      await expect(a.stop()).resolves.toBe(true);
      expect(await waitFor(() => b.isLeader(), 3000)).toBe(true);
      expect(await store.get(key)).toBe("instance-redis-b");
      await expect(b.stop()).resolves.toBe(true);
      expect(await store.get(key)).toBeNull();
    } finally {
      await clients.command.del(key).catch(() => {});
    }
  });
});
