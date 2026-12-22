import http from "node:http";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import WebSocket from "ws";
import { createApp } from "../server/src/app.js";
import { config } from "../server/src/config.js";
import { connectDb, disconnectDb } from "../server/src/db.js";
import { seedUsers } from "../server/src/seed.js";
import {
  createLeaderElection,
  createMemoryLeaderStore,
  pausedKey,
  setLeaderElection,
  stopLeaderElection
} from "../server/src/engine/leader.js";
import { ensureRegisteredMatches } from "../server/src/engine/match-registry.js";
import {
  isMatchPaused,
  isSimulatorPaused,
  refreshMatchPaused,
  refreshSimulatorPaused,
  requestMatchTick,
  requestSimulatorTick,
  setBallPublisher,
  setMatchPaused,
  setSimulatorPaused,
  startSimulator,
  stopSimulator
} from "../server/src/engine/simulator.js";
import { createHub } from "../server/src/realtime/hub.js";
import { Ball, ChatMessage, Counter, Match, Prediction, User } from "../server/src/models.js";

const app = createApp();
const originalMatchCount = config.matchCount;
const MATCH_IDS = ["demo", "match-2", "match-3"];
const elections = [];
const sockets = [];
const silentLogger = { log: () => {}, warn: () => {}, error: () => {} };
let adminToken;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForAsync(condition, description, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await condition()) return;
    await sleep(15);
  }
  if (await condition()) return;
  throw new Error(`Timed out waiting for: ${description}`);
}

async function seqByMatch() {
  const matches = await Match.find({ _id: { $in: MATCH_IDS } }).lean();
  const seqs = { demo: 0, "match-2": 0, "match-3": 0 };
  for (const match of matches) seqs[match._id] = match.currentSeq;
  return seqs;
}

async function stopAndDrain() {
  stopSimulator();
  await requestSimulatorTick();
}

async function unpauseAll() {
  for (const matchId of MATCH_IDS) await setMatchPaused(matchId, false);
}

function makeElection(store, instanceId, options = {}) {
  const election = createLeaderElection({
    store,
    instanceId,
    ttlMs: 300,
    heartbeatMs: 30,
    safetyMarginMs: 50,
    logger: silentLogger,
    ...options
  });
  elections.push(election);
  return election;
}

function connect(baseUrl, query) {
  const ws = new WebSocket(`${baseUrl}/ws?${query}`);
  sockets.push(ws);
  const client = { ws, messages: [], closeCode: null };
  ws.on("message", (data) => client.messages.push(JSON.parse(data.toString())));
  ws.on("close", (code) => {
    client.closeCode = code;
  });
  return client;
}

function ballMessages(client) {
  return client.messages.filter((message) => message.type === "ball");
}

async function simulateAction(matchId, action) {
  return request(app)
    .post(`/api/matches/${matchId}/simulate`)
    .set("Authorization", `Bearer ${adminToken}`)
    .send({ action });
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
  const login = await request(app)
    .post("/api/auth/login")
    .send({ email: "admin@krikbuzz.live", password: "admin12345" });
  expect(login.status).toBe(200);
  adminToken = login.body.token;
}, 180000);

beforeEach(async () => {
  await stopAndDrain();
  await stopLeaderElection();
  setBallPublisher(() => {});
  config.matchCount = 3;
  await Promise.all([
    Match.deleteMany({}),
    Ball.deleteMany({}),
    Counter.deleteMany({}),
    Prediction.deleteMany({}),
    ChatMessage.deleteMany({})
  ]);
  await unpauseAll();
});

afterEach(async () => {
  await stopAndDrain();
  for (const ws of sockets.splice(0)) ws.terminate();
  await stopLeaderElection();
  while (elections.length > 0) {
    await elections.pop().stop();
  }
  await unpauseAll();
  setBallPublisher(() => {});
  config.matchCount = originalMatchCount;
});

afterAll(async () => {
  await stopAndDrain();
  config.matchCount = originalMatchCount;
  await disconnectDb();
}, 60000);

describe("S8 multi-match simulator ticking", () => {
  it("ticks three matches concurrently with independent contiguous seqs and stops cleanly", async () => {
    await startSimulator(50);
    await waitForAsync(async () => {
      const seqs = await seqByMatch();
      return MATCH_IDS.every((matchId) => seqs[matchId] >= 3);
    }, "all three matches to reach seq 3");
    await stopAndDrain();
    const stoppedSeqs = await seqByMatch();
    await sleep(220);
    expect(await seqByMatch()).toEqual(stoppedSeqs);

    const matches = await Match.find({}).sort({ _id: 1 }).lean();
    expect(matches.map((match) => match._id)).toEqual(["demo", "match-2", "match-3"]);
    const firstBatters = {};
    for (const matchId of MATCH_IDS) {
      const currentSeq = stoppedSeqs[matchId];
      expect(currentSeq).toBeGreaterThanOrEqual(3);
      const balls = await Ball.find({ matchId }).sort({ seq: 1 }).lean();
      expect(balls.map((ball) => ball.seq)).toEqual(
        Array.from({ length: currentSeq }, (_, index) => index + 1)
      );
      expect(balls.every((ball) => ball.matchId === matchId)).toBe(true);
      expect((await Counter.findById(`seq:${matchId}`)).value).toBe(currentSeq);
      firstBatters[matchId] = balls[0].batter;
    }
    expect(firstBatters).toEqual({
      demo: "Aarav Shah",
      "match-2": "Aarush Bhatt",
      "match-3": "Aniket Banerjee"
    });
    expect(await Ball.countDocuments({})).toBe(
      MATCH_IDS.reduce((total, matchId) => total + stoppedSeqs[matchId], 0)
    );
  });

  it("delivers each match balls only to its own websocket room while all three tick", async () => {
    const hub = createHub({ bus: null });
    const server = http.createServer(app);
    hub.attachHub(server);
    setBallPublisher(hub.publishBall);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const baseUrl = `ws://127.0.0.1:${server.address().port}`;
    try {
      const clients = {};
      for (const matchId of MATCH_IDS) {
        clients[matchId] = connect(baseUrl, `matchId=${matchId}&since=0`);
      }
      await waitForAsync(
        () =>
          MATCH_IDS.every((matchId) =>
            clients[matchId].messages.some((message) => message.type === "caught_up")
          ),
        "all three room clients to catch up"
      );
      await startSimulator(50);
      await waitForAsync(
        () => MATCH_IDS.every((matchId) => ballMessages(clients[matchId]).length >= 3),
        "each room client to receive at least three balls"
      );
      await stopAndDrain();
      await sleep(250);
      const seqs = await seqByMatch();
      for (const matchId of MATCH_IDS) {
        const received = ballMessages(clients[matchId]);
        expect(received.length).toBeGreaterThanOrEqual(3);
        expect(received.length).toBe(seqs[matchId]);
        expect(received.map((message) => message.seq)).toEqual(
          Array.from({ length: received.length }, (_, index) => index + 1)
        );
        expect(received.every((message) => message.matchId === matchId)).toBe(true);
        expect(received.every((message) => message.match.id === matchId)).toBe(true);
        const tagged = clients[matchId].messages.filter((message) => message.matchId);
        expect(tagged.every((message) => message.matchId === matchId)).toBe(true);
        expect(clients[matchId].closeCode).toBeNull();
      }
    } finally {
      await stopAndDrain();
      for (const ws of sockets.splice(0)) ws.terminate();
      hub.close();
      await new Promise((resolve) => server.close(resolve));
      setBallPublisher(() => {});
    }
  });

  it("bowls on requestMatchTick only for the requested unpaused match", async () => {
    await ensureRegisteredMatches();
    await requestMatchTick("match-2");
    expect(await seqByMatch()).toEqual({ demo: 0, "match-2": 0, "match-3": 0 });

    await setMatchPaused("match-3", true);
    await startSimulator(60000);
    await requestMatchTick("match-2");
    await requestMatchTick("match-3");
    const seqs = await seqByMatch();
    expect(seqs["match-2"]).toBe(1);
    expect(seqs["match-3"]).toBe(0);
    expect(seqs.demo).toBeLessThanOrEqual(1);

    await setMatchPaused("match-3", false);
    await requestMatchTick("match-3");
    expect((await seqByMatch())["match-3"]).toBe(1);
    await stopAndDrain();
  });
});

describe("S8 per-match pause", () => {
  it("pauses one match mid-run while the others continue, then resumes it", async () => {
    await startSimulator(50);
    await waitForAsync(async () => {
      const seqs = await seqByMatch();
      return MATCH_IDS.every((matchId) => seqs[matchId] >= 2);
    }, "all three matches to reach seq 2 before pausing");

    await setMatchPaused("match-2", true);
    expect(isMatchPaused("match-2")).toBe(true);
    expect(isMatchPaused("demo")).toBe(false);
    expect(isMatchPaused("match-3")).toBe(false);

    let settledSeq = -1;
    await waitForAsync(async () => {
      const current = (await seqByMatch())["match-2"];
      const stable = current === settledSeq;
      settledSeq = current;
      if (!stable) await sleep(300);
      return stable;
    }, "match-2 seq to settle after pausing");
    const pausedSeqs = await seqByMatch();
    await waitForAsync(async () => {
      const seqs = await seqByMatch();
      return seqs.demo > pausedSeqs.demo && seqs["match-3"] > pausedSeqs["match-3"];
    }, "demo and match-3 to keep ticking while match-2 is paused");
    expect((await seqByMatch())["match-2"]).toBe(pausedSeqs["match-2"]);

    await setMatchPaused("match-2", false);
    expect(isMatchPaused("match-2")).toBe(false);
    await waitForAsync(
      async () => (await seqByMatch())["match-2"] > pausedSeqs["match-2"],
      "match-2 to tick again after resume"
    );
    await stopAndDrain();
  });

  it("keeps shared pause state separate per match in the leader store", async () => {
    const store = createMemoryLeaderStore();
    const election = makeElection(store, "instance-a");
    await election.start();
    setLeaderElection(election);

    expect(pausedKey("demo")).toBe("krikbuzz:paused:demo");
    expect(pausedKey("match-2")).toBe("krikbuzz:paused:match-2");
    expect(pausedKey("match-3")).toBe("krikbuzz:paused:match-3");

    await expect(setMatchPaused("match-2", true)).resolves.toBe(true);
    expect(await store.get(pausedKey("match-2"))).toBe("1");
    expect(await store.get(pausedKey("demo"))).toBeNull();
    expect(await store.get(pausedKey("match-3"))).toBeNull();
    expect(isMatchPaused("match-2")).toBe(true);
    expect(isMatchPaused("demo")).toBe(false);
    expect(isMatchPaused("match-3")).toBe(false);

    await store.set(pausedKey("match-3"), "1");
    expect(isMatchPaused("match-3")).toBe(false);
    await expect(refreshMatchPaused("match-3")).resolves.toBe(true);
    expect(isMatchPaused("match-3")).toBe(true);
    expect(isMatchPaused("demo")).toBe(false);
    expect(isMatchPaused("match-2")).toBe(true);

    await store.del(pausedKey("match-2"));
    await expect(refreshMatchPaused("match-2")).resolves.toBe(false);
    expect(isMatchPaused("match-2")).toBe(false);
    expect(isMatchPaused("match-3")).toBe(true);

    await expect(setSimulatorPaused(true)).resolves.toBe(true);
    expect(isSimulatorPaused()).toBe(true);
    expect(isMatchPaused("demo")).toBe(true);
    expect(await store.get(pausedKey("demo"))).toBe("1");
    await store.del(pausedKey("demo"));
    await expect(refreshSimulatorPaused()).resolves.toBe(false);
    expect(isSimulatorPaused()).toBe(false);
    expect(isMatchPaused("match-3")).toBe(true);

    await setMatchPaused("match-3", false);
    expect(await store.get(pausedKey("match-3"))).toBeNull();
    expect(isMatchPaused("match-3")).toBe(false);
  });

  it("honours a shared per-match pause written by another instance while ticking", async () => {
    const store = createMemoryLeaderStore();
    const election = makeElection(store, "instance-a");
    await election.start();
    expect(election.isLeader()).toBe(true);
    setLeaderElection(election);
    await store.set(pausedKey("match-2"), "1");
    expect(isMatchPaused("match-2")).toBe(false);

    await startSimulator(50);
    await waitForAsync(async () => {
      const seqs = await seqByMatch();
      return seqs.demo >= 3 && seqs["match-3"] >= 3;
    }, "demo and match-3 to tick while match-2 is shared-paused");
    expect((await seqByMatch())["match-2"]).toBe(0);
    expect(await Ball.countDocuments({ matchId: "match-2" })).toBe(0);
    expect(isMatchPaused("match-2")).toBe(true);
    expect(isMatchPaused("demo")).toBe(false);
    expect(isMatchPaused("match-3")).toBe(false);

    await store.del(pausedKey("match-2"));
    await waitForAsync(
      async () => (await seqByMatch())["match-2"] >= 2,
      "match-2 to tick after the shared pause is removed"
    );
    expect(isMatchPaused("match-2")).toBe(false);
    await stopAndDrain();
  });
});

describe("S8 leader gating across matches", () => {
  it("bowls none of the three matches as follower and ticks all three after takeover", async () => {
    const store = createMemoryLeaderStore();
    const leader = makeElection(store, "instance-a");
    const follower = makeElection(store, "instance-b");
    await leader.start();
    await follower.start();
    expect(leader.isLeader()).toBe(true);
    expect(follower.isLeader()).toBe(false);
    setLeaderElection(follower);

    await startSimulator(50);
    await sleep(350);
    expect(await seqByMatch()).toEqual({ demo: 0, "match-2": 0, "match-3": 0 });
    expect(await Ball.countDocuments({})).toBe(0);

    await leader.stop();
    await waitForAsync(() => follower.isLeader(), "follower to take over leadership", 3000);
    await waitForAsync(async () => {
      const seqs = await seqByMatch();
      return MATCH_IDS.every((matchId) => seqs[matchId] >= 2);
    }, "all three matches to tick after takeover");
    await stopAndDrain();
    const seqs = await seqByMatch();
    for (const matchId of MATCH_IDS) {
      const balls = await Ball.find({ matchId }).sort({ seq: 1 }).lean();
      expect(balls.length).toBe(seqs[matchId]);
      expect(balls.map((ball) => ball.seq)).toEqual(
        Array.from({ length: seqs[matchId] }, (_, index) => index + 1)
      );
    }
  });
});

describe("S8 admin simulate pause per match", () => {
  it("reports the paused field for the requested match only at count 3", async () => {
    await ensureRegisteredMatches();

    const pausedMatch2 = await simulateAction("match-2", "pause");
    expect(pausedMatch2.status).toBe(200);
    expect(Object.keys(pausedMatch2.body).sort()).toEqual(["action", "ball", "match", "paused"]);
    expect(pausedMatch2.body.action).toBe("pause");
    expect(pausedMatch2.body.paused).toBe(true);
    expect(pausedMatch2.body.match.id).toBe("match-2");
    expect(pausedMatch2.body.match.currentSeq).toBe(0);
    expect(pausedMatch2.body.ball).toBeNull();
    expect(isMatchPaused("match-2")).toBe(true);
    expect(isMatchPaused("demo")).toBe(false);
    expect(isMatchPaused("match-3")).toBe(false);

    const resumedDemo = await simulateAction("demo", "resume");
    expect(resumedDemo.status).toBe(200);
    expect(resumedDemo.body.action).toBe("resume");
    expect(resumedDemo.body.paused).toBe(false);
    expect(resumedDemo.body.match.id).toBe("demo");
    expect(isMatchPaused("match-2")).toBe(true);

    const pausedDemo = await simulateAction("demo", "pause");
    const pausedMatch3 = await simulateAction("match-3", "pause");
    expect(pausedDemo.body.paused).toBe(true);
    expect(pausedDemo.body.match.id).toBe("demo");
    expect(pausedMatch3.body.paused).toBe(true);
    expect(pausedMatch3.body.match.id).toBe("match-3");
    expect(MATCH_IDS.every((matchId) => isMatchPaused(matchId))).toBe(true);

    const resumedMatch2 = await simulateAction("match-2", "resume");
    expect(resumedMatch2.status).toBe(200);
    expect(resumedMatch2.body.paused).toBe(false);
    expect(resumedMatch2.body.match.id).toBe("match-2");
    expect(isMatchPaused("match-2")).toBe(false);
    expect(isMatchPaused("demo")).toBe(true);
    expect(isMatchPaused("match-3")).toBe(true);

    const ball = await simulateAction("match-2", "ball");
    expect(ball.status).toBe(200);
    expect(ball.body.action).toBe("ball");
    expect(ball.body.paused).toBe(false);
    expect(ball.body.match.id).toBe("match-2");
    expect(ball.body.match.currentSeq).toBe(1);
    expect(ball.body.ball.matchId).toBe("match-2");
    expect(ball.body.ball.seq).toBe(1);
    expect(await seqByMatch()).toEqual({ demo: 0, "match-2": 1, "match-3": 0 });
  });

  it("keeps the demo-only ticker and pause shape unchanged at count 1", async () => {
    config.matchCount = 1;
    await startSimulator(50);
    await waitForAsync(
      async () => (await seqByMatch()).demo >= 3,
      "demo to tick at count 1"
    );
    await stopAndDrain();
    const matches = await Match.find({}).lean();
    expect(matches.map((match) => match._id)).toEqual(["demo"]);
    expect(await Match.findById("match-2")).toBeNull();
    expect(await Match.findById("match-3")).toBeNull();
    expect(await Ball.countDocuments({ matchId: { $ne: "demo" } })).toBe(0);
    const tickedSeq = (await seqByMatch()).demo;
    expect(tickedSeq).toBeGreaterThanOrEqual(3);

    const paused = await simulateAction("demo", "pause");
    expect(paused.status).toBe(200);
    expect(Object.keys(paused.body).sort()).toEqual(["action", "ball", "match", "paused"]);
    expect(paused.body.action).toBe("pause");
    expect(paused.body.paused).toBe(true);
    expect(paused.body.match.id).toBe("demo");
    expect(paused.body.match.currentSeq).toBe(tickedSeq);
    expect(paused.body.ball.matchId).toBe("demo");
    expect(paused.body.ball.seq).toBe(tickedSeq);
    expect(isSimulatorPaused()).toBe(true);
    expect(isMatchPaused("demo")).toBe(true);

    await startSimulator(50);
    await sleep(250);
    expect((await seqByMatch()).demo).toBe(tickedSeq);

    const resumed = await simulateAction("demo", "resume");
    expect(resumed.status).toBe(200);
    expect(Object.keys(resumed.body).sort()).toEqual(["action", "ball", "match", "paused"]);
    expect(resumed.body.action).toBe("resume");
    expect(resumed.body.paused).toBe(false);
    expect(resumed.body.match.id).toBe("demo");
    expect(isSimulatorPaused()).toBe(false);
    await waitForAsync(
      async () => (await seqByMatch()).demo > tickedSeq,
      "demo to tick again after resume at count 1"
    );
    await stopAndDrain();
    expect((await Match.find({}).lean()).map((match) => match._id)).toEqual(["demo"]);
  });
});
