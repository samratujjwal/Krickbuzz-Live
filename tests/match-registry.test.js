import http from "node:http";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import WebSocket from "ws";
import { createApp } from "../server/src/app.js";
import { config } from "../server/src/config.js";
import { connectDb, disconnectDb } from "../server/src/db.js";
import { seedUsers } from "../server/src/seed.js";
import {
  isMatchPaused,
  queueBallForMatch,
  setBallPublisher,
  setMatchPaused,
  simulateOneBall,
  simulateOneBallForMatch
} from "../server/src/engine/simulator.js";
import {
  createLeaderElection,
  createMemoryLeaderStore,
  pausedKey,
  setLeaderElection,
  stopLeaderElection
} from "../server/src/engine/leader.js";
import {
  DEMO_MATCH_ID,
  ensureDemoMatch,
  ensureMatch,
  ensureRegisteredMatches,
  isRegisteredMatchId,
  knownMatchDefinition,
  matchDefinition,
  matchIdForIndex,
  registeredMatchDefinitions,
  teamsForMatch
} from "../server/src/engine/match-registry.js";
import { attachHub, createHub, publishBall } from "../server/src/realtime/hub.js";
import { matchView } from "../server/src/views.js";
import { Ball, ChatMessage, Counter, Match, Prediction, User } from "../server/src/models.js";

const app = createApp();
const originalMatchCount = config.matchCount;
const sockets = [];
let server;
let baseUrl;
let adminToken;

const single = { batRuns: 1, extraType: "none", extraRuns: 0, wicket: false };
const four = { batRuns: 4, extraType: "none", extraRuns: 0, wicket: false };
const six = { batRuns: 6, extraType: "none", extraRuns: 0, wicket: false };

const MATCH_VIEW_KEYS = [
  "battingTeam",
  "bowler",
  "bowlingTeam",
  "currentSeq",
  "firstInningsScore",
  "id",
  "innings",
  "lastWicket",
  "matchNumber",
  "nonStriker",
  "result",
  "score",
  "status",
  "striker",
  "teams",
  "thisOver",
  "updatedAt"
];

const MATCH_LIST_KEYS = [
  "battingTeam",
  "bowler",
  "bowlingTeam",
  "currentSeq",
  "firstInningsScore",
  "id",
  "innings",
  "lastWicket",
  "matchNumber",
  "nonStriker",
  "paused",
  "result",
  "score",
  "status",
  "striker",
  "teams",
  "thisOver",
  "updatedAt"
];

const MATCH_IDS = ["demo", "match-2", "match-3"];
const silentLogger = { log: () => {}, warn: () => {}, error: () => {} };

const SCORE_KEYS = [
  "ballsLeft",
  "crr",
  "legalBalls",
  "overs",
  "projected",
  "runs",
  "runsNeeded",
  "target",
  "wickets"
];

function sortedKeys(value) {
  return Object.keys(value).sort();
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function waitFor(predicate, description, timeoutMs = 10000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const timer = setInterval(() => {
      if (predicate()) {
        clearInterval(timer);
        resolve();
      } else if (Date.now() - started > timeoutMs) {
        clearInterval(timer);
        reject(new Error(`Timed out waiting for: ${description}`));
      }
    }, 10);
  });
}

function connect(query, url = baseUrl) {
  const ws = new WebSocket(`${url}/ws?${query}`);
  sockets.push(ws);
  const client = { ws, messages: [], closeCode: null, closeReason: null };
  ws.on("message", (data) => client.messages.push(JSON.parse(data.toString())));
  ws.on("close", (code, reason) => {
    client.closeCode = code;
    client.closeReason = reason.toString();
  });
  return client;
}

function ballMessages(client) {
  return client.messages.filter((message) => message.type === "ball");
}

async function unpauseAllMatches() {
  for (const matchId of MATCH_IDS) await setMatchPaused(matchId, false);
}

async function installSharedPauseStore() {
  const store = createMemoryLeaderStore();
  const election = createLeaderElection({
    store,
    instanceId: "instance-a",
    ttlMs: 300,
    heartbeatMs: 30,
    safetyMarginMs: 50,
    logger: silentLogger
  });
  await election.start();
  setLeaderElection(election);
  return store;
}

async function resetMatches() {
  await Promise.all([
    Match.deleteMany({}),
    Ball.deleteMany({}),
    Counter.deleteMany({}),
    Prediction.deleteMany({}),
    ChatMessage.deleteMany({})
  ]);
}

beforeAll(async () => {
  await connectDb(process.env.TEST_MONGODB_URI || "");
  await Promise.all([User.deleteMany({}), Match.deleteMany({}), Ball.deleteMany({}), Counter.deleteMany({})]);
  await seedUsers();
  const login = await request(app)
    .post("/api/auth/login")
    .send({ email: "admin@krikbuzz.live", password: "admin12345" });
  expect(login.status).toBe(200);
  adminToken = login.body.token;
  server = http.createServer(app);
  attachHub(server);
  setBallPublisher(publishBall);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `ws://127.0.0.1:${server.address().port}`;
}, 180000);

beforeEach(async () => {
  config.matchCount = 1;
  await stopLeaderElection();
  await unpauseAllMatches();
  await resetMatches();
});

afterEach(async () => {
  for (const ws of sockets.splice(0)) ws.terminate();
  await unpauseAllMatches();
  await stopLeaderElection();
});

afterAll(async () => {
  config.matchCount = originalMatchCount;
  await unpauseAllMatches();
  await stopLeaderElection();
  for (const ws of sockets.splice(0)) ws.terminate();
  await new Promise((resolve) => server.close(resolve));
  await disconnectDb();
}, 60000);

describe("S7 match registry definitions", () => {
  it("registers demo only at count 1 and demo plus match-2 plus match-3 at count 3", () => {
    expect(DEMO_MATCH_ID).toBe("demo");
    expect(matchIdForIndex(0)).toBe("demo");
    expect(matchIdForIndex(1)).toBe("match-2");
    expect(matchIdForIndex(2)).toBe("match-3");

    const one = registeredMatchDefinitions(1);
    expect(one.map((definition) => definition.id)).toEqual(["demo"]);
    expect(one.map((definition) => definition.teamCodes)).toEqual([["MUM", "DEL"]]);

    const three = registeredMatchDefinitions(3);
    expect(three.map((definition) => definition.id)).toEqual(["demo", "match-2", "match-3"]);
    expect(three.map((definition) => definition.index)).toEqual([0, 1, 2]);
    expect(three.map((definition) => definition.teamCodes)).toEqual([
      ["MUM", "DEL"],
      ["BLR", "HYD"],
      ["KOL", "JAI"]
    ]);

    expect(matchDefinition("demo", 1).teamCodes).toEqual(["MUM", "DEL"]);
    expect(matchDefinition("match-2", 1)).toBeNull();
    expect(matchDefinition("match-3", 1)).toBeNull();
    expect(matchDefinition("match-2", 3).teamCodes).toEqual(["BLR", "HYD"]);
    expect(matchDefinition("match-3", 3).teamCodes).toEqual(["KOL", "JAI"]);
    expect(matchDefinition("match-4", 3)).toBeNull();
    expect(matchDefinition("no-such-match", 3)).toBeNull();

    expect(knownMatchDefinition("match-2").teamCodes).toEqual(["BLR", "HYD"]);
    expect(knownMatchDefinition("no-such-match")).toBeNull();

    expect(isRegisteredMatchId("demo", 1)).toBe(true);
    expect(isRegisteredMatchId("match-2", 1)).toBe(false);
    expect(isRegisteredMatchId("match-2", 3)).toBe(true);
    expect(isRegisteredMatchId("match-3", 3)).toBe(true);
    expect(isRegisteredMatchId("match-4", 3)).toBe(false);
    expect(isRegisteredMatchId("no-such-match", 3)).toBe(false);
  });

  it("rejects invalid registry counts", () => {
    expect(() => registeredMatchDefinitions(0)).toThrow(/Match count/);
    expect(() => registeredMatchDefinitions(11)).toThrow(/Match count/);
    expect(() => registeredMatchDefinitions(2.5)).toThrow(/Match count/);
    expect(() => matchDefinition("demo", 0)).toThrow(/Match count/);
  });

  it("gives the three registered matches six distinct teams with distinct players", () => {
    const definitions = registeredMatchDefinitions(3);
    const teams = definitions.flatMap((definition) => definition.teams);
    expect(teams.map((team) => team.code)).toEqual(["MUM", "DEL", "BLR", "HYD", "KOL", "JAI"]);
    expect(teams.map((team) => team.name)).toEqual([
      "Mumbai Meteors",
      "Delhi Dynamos",
      "Bengaluru Bolts",
      "Hyderabad Hawks",
      "Kolkata Comets",
      "Jaipur Jaguars"
    ]);
    expect(new Set(teams.map((team) => team.code)).size).toBe(6);
    for (const team of teams) {
      expect(team.players).toHaveLength(11);
      expect(new Set(team.players).size).toBe(11);
    }
    const players = teams.flatMap((team) => team.players);
    expect(players).toHaveLength(66);
    expect(new Set(players).size).toBe(66);

    expect(teamsForMatch("demo").map((team) => team.code)).toEqual(["MUM", "DEL"]);
    expect(teamsForMatch("match-2").map((team) => team.code)).toEqual(["BLR", "HYD"]);
    expect(teamsForMatch("match-3").map((team) => team.code)).toEqual(["KOL", "JAI"]);
  });
});

describe("S7 match registry seeding", () => {
  it("seeds demo only at count 1 and creates nothing for unregistered ids", async () => {
    expect(await ensureMatch("match-2")).toBeNull();
    expect(await ensureMatch("match-3")).toBeNull();
    expect(await ensureMatch("no-such-match")).toBeNull();
    expect(await Match.countDocuments({})).toBe(0);

    const seeded = await ensureRegisteredMatches();
    expect(seeded.map((match) => match._id)).toEqual(["demo"]);
    expect(seeded[0].teamCodes).toEqual(["MUM", "DEL"]);
    expect(await Match.countDocuments({})).toBe(1);
    expect(await Match.findById("match-2")).toBeNull();

    await expect(simulateOneBallForMatch("match-2", single)).rejects.toThrow("Match not found: match-2");
    expect(await Match.findById("match-2")).toBeNull();
    expect(await Ball.countDocuments({})).toBe(0);
  });

  it("seeds three matches at count 3 idempotently without resetting live state", async () => {
    config.matchCount = 3;
    const first = await ensureRegisteredMatches();
    expect(first.map((match) => match._id)).toEqual(["demo", "match-2", "match-3"]);
    expect(first.map((match) => match.teamCodes)).toEqual([
      ["MUM", "DEL"],
      ["BLR", "HYD"],
      ["KOL", "JAI"]
    ]);
    expect(first.map((match) => teamsForMatch(match).map((team) => team.code))).toEqual([
      ["MUM", "DEL"],
      ["BLR", "HYD"],
      ["KOL", "JAI"]
    ]);
    const createdAt = first.map((match) => match.createdAt.getTime());

    const second = await ensureRegisteredMatches();
    expect(second.map((match) => match._id)).toEqual(["demo", "match-2", "match-3"]);
    expect(second.map((match) => match.createdAt.getTime())).toEqual(createdAt);
    expect(await Match.countDocuments({})).toBe(3);

    await simulateOneBallForMatch("match-2", four);
    const third = await ensureRegisteredMatches();
    const match2 = third.find((match) => match._id === "match-2");
    expect(match2.currentSeq).toBe(1);
    expect(match2.innings.runs).toBe(4);
    expect(match2.createdAt.getTime()).toBe(createdAt[1]);
    expect(await Match.countDocuments({})).toBe(3);
    expect(await Ball.countDocuments({ matchId: "match-2" })).toBe(1);
  });

  it("creates exactly one document when the same match is ensured concurrently", async () => {
    config.matchCount = 3;
    const ensured = await Promise.all([
      ensureMatch("match-3"),
      ensureMatch("match-3"),
      ensureMatch("match-3")
    ]);
    expect(ensured.map((match) => match._id)).toEqual(["match-3", "match-3", "match-3"]);
    expect(ensured.map((match) => match.teamCodes)).toEqual([
      ["KOL", "JAI"],
      ["KOL", "JAI"],
      ["KOL", "JAI"]
    ]);
    expect(await Match.countDocuments({ _id: "match-3" })).toBe(1);
  });

  it("backfills teamCodes on legacy match documents that predate the registry", async () => {
    await Match.create({ _id: "demo" });
    const demo = await ensureDemoMatch();
    expect(demo.teamCodes).toEqual(["MUM", "DEL"]);
    expect(matchView(demo).teams).toEqual([
      { code: "MUM", name: "Mumbai Meteors" },
      { code: "DEL", name: "Delhi Dynamos" }
    ]);

    config.matchCount = 3;
    await Match.create({ _id: "match-2" });
    const match2 = await ensureMatch("match-2");
    expect(match2.teamCodes).toEqual(["BLR", "HYD"]);
    expect(matchView(match2).teams).toEqual([
      { code: "BLR", name: "Bengaluru Bolts" },
      { code: "HYD", name: "Hyderabad Hawks" }
    ]);
    expect(await Match.countDocuments({})).toBe(2);
  });
});

describe("S7 per-match sequence independence", () => {
  it("keeps seq, score, balls and counters independent per match", async () => {
    config.matchCount = 3;
    await ensureRegisteredMatches();

    const match2First = await simulateOneBallForMatch("match-2", four);
    const match2Second = await simulateOneBallForMatch("match-2", four);
    const match3First = await simulateOneBallForMatch("match-3", single);
    const demoFirst = await simulateOneBallForMatch("demo", six);

    expect(match2First.seq).toBe(1);
    expect(match2Second.seq).toBe(2);
    expect(match3First.seq).toBe(1);
    expect(demoFirst.seq).toBe(1);
    expect(match2First.matchId).toBe("match-2");
    expect(match3First.matchId).toBe("match-3");
    expect(demoFirst.matchId).toBe("demo");
    expect(match2First.batter).toBe("Aarush Bhatt");
    expect(match2First.bowler).toBe("Zaid Hussain");
    expect(match3First.batter).toBe("Aniket Banerjee");
    expect(match3First.bowler).toBe("Om Prakash Yadav");
    expect(demoFirst.batter).toBe("Aarav Shah");
    expect(demoFirst.bowler).toBe("Veer Saxena");

    queueBallForMatch("match-3", four);
    queueBallForMatch("match-2", single);
    await queueBallForMatch("match-3", single);

    const demo = await Match.findById("demo");
    const match2 = await Match.findById("match-2");
    const match3 = await Match.findById("match-3");
    expect(demo.currentSeq).toBe(1);
    expect(demo.innings.runs).toBe(6);
    expect(match2.currentSeq).toBe(3);
    expect(match2.innings.runs).toBe(9);
    expect(match3.currentSeq).toBe(3);
    expect(match3.innings.runs).toBe(6);

    const demoBalls = await Ball.find({ matchId: "demo" }).sort({ seq: 1 });
    const match2Balls = await Ball.find({ matchId: "match-2" }).sort({ seq: 1 });
    const match3Balls = await Ball.find({ matchId: "match-3" }).sort({ seq: 1 });
    expect(demoBalls.map((ball) => ball.seq)).toEqual([1]);
    expect(match2Balls.map((ball) => ball.seq)).toEqual([1, 2, 3]);
    expect(match3Balls.map((ball) => ball.seq)).toEqual([1, 2, 3]);
    expect(match2Balls.every((ball) => ball.matchId === "match-2")).toBe(true);
    expect(match3Balls.every((ball) => ball.matchId === "match-3")).toBe(true);

    expect((await Counter.findById("seq:demo")).value).toBe(1);
    expect((await Counter.findById("seq:match-2")).value).toBe(3);
    expect((await Counter.findById("seq:match-3")).value).toBe(3);
  });
});

describe("S7 matches API", () => {
  it("keeps the demo contract and view shape unchanged at count 1", async () => {
    await simulateOneBall(four);
    await simulateOneBall(single);

    const list = await request(app).get("/api/matches");
    expect(list.status).toBe(200);
    expect(list.body.matches).toHaveLength(1);
    const demo = list.body.matches[0];
    expect(sortedKeys(demo)).toEqual(MATCH_LIST_KEYS);
    expect(sortedKeys(demo.score)).toEqual(SCORE_KEYS);
    expect(demo.paused).toBe(false);
    expect(demo.id).toBe("demo");
    expect(demo.matchNumber).toBe(1);
    expect(demo.status).toBe("live");
    expect(demo.result).toBeNull();
    expect(demo.teams).toEqual([
      { code: "MUM", name: "Mumbai Meteors" },
      { code: "DEL", name: "Delhi Dynamos" }
    ]);
    expect(demo.battingTeam).toBe("MUM");
    expect(demo.bowlingTeam).toBe("DEL");
    expect(demo.innings).toBe(1);
    expect(demo.score.runs).toBe(5);
    expect(demo.score.wickets).toBe(0);
    expect(demo.score.legalBalls).toBe(2);
    expect(demo.score.overs).toBe("0.2");
    expect(demo.striker).toBe("Rohan Verma");
    expect(demo.nonStriker).toBe("Aarav Shah");
    expect(demo.bowler).toBe("Veer Saxena");
    expect(demo.currentSeq).toBe(2);
    expect(demo.teamCodes).toBeUndefined();

    const one = await request(app).get("/api/matches/demo");
    expect(one.status).toBe(200);
    expect(sortedKeys(one.body.match)).toEqual(MATCH_VIEW_KEYS);
    expect(one.body.match.score.runs).toBe(5);
    expect(one.body.match.currentSeq).toBe(2);

    const balls = await request(app).get("/api/matches/demo/balls?since=0");
    expect(balls.status).toBe(200);
    expect(balls.body.currentSeq).toBe(2);
    expect(balls.body.balls.map((ball) => ball.seq)).toEqual([1, 2]);
    expect(balls.body.balls.map((ball) => ball.matchId)).toEqual(["demo", "demo"]);

    const direct = matchView(await Match.findById("demo"));
    expect(sortedKeys(direct)).toEqual(MATCH_VIEW_KEYS);
    expect(sortedKeys(direct.score)).toEqual(SCORE_KEYS);
  });

  it("lists matches in registry order with the demo shape at count 3", async () => {
    config.matchCount = 3;
    const list = await request(app).get("/api/matches");
    expect(list.status).toBe(200);
    expect(list.body.matches.map((match) => match.id)).toEqual(["demo", "match-2", "match-3"]);
    expect(list.body.matches.map((match) => match.teams.map((team) => team.code))).toEqual([
      ["MUM", "DEL"],
      ["BLR", "HYD"],
      ["KOL", "JAI"]
    ]);
    expect(list.body.matches.map((match) => match.battingTeam)).toEqual(["MUM", "BLR", "KOL"]);
    expect(list.body.matches.map((match) => match.bowlingTeam)).toEqual(["DEL", "HYD", "JAI"]);
    expect(list.body.matches.map((match) => match.striker)).toEqual([
      "Aarav Shah",
      "Aarush Bhatt",
      "Aniket Banerjee"
    ]);
    expect(list.body.matches.map((match) => match.bowler)).toEqual([
      "Veer Saxena",
      "Zaid Hussain",
      "Om Prakash Yadav"
    ]);
    for (const match of list.body.matches) {
      expect(sortedKeys(match)).toEqual(MATCH_LIST_KEYS);
      expect(sortedKeys(match.score)).toEqual(SCORE_KEYS);
      expect(match.paused).toBe(false);
      expect(match.status).toBe("live");
      expect(match.matchNumber).toBe(1);
      expect(match.currentSeq).toBe(0);
      expect(match.score.runs).toBe(0);
      expect(match.teamCodes).toBeUndefined();
      for (const team of match.teams) {
        expect(sortedKeys(team)).toEqual(["code", "name"]);
      }
    }

    const match2 = await request(app).get("/api/matches/match-2");
    expect(match2.status).toBe(200);
    expect(match2.body.match.id).toBe("match-2");
    expect(match2.body.match.teams).toEqual([
      { code: "BLR", name: "Bengaluru Bolts" },
      { code: "HYD", name: "Hyderabad Hawks" }
    ]);

    await simulateOneBallForMatch("match-3", four);
    const match3Balls = await request(app).get("/api/matches/match-3/balls?since=0");
    expect(match3Balls.status).toBe(200);
    expect(match3Balls.body.currentSeq).toBe(1);
    expect(match3Balls.body.balls).toHaveLength(1);
    expect(match3Balls.body.balls[0].matchId).toBe("match-3");
    expect(match3Balls.body.balls[0].seq).toBe(1);
    const match2Balls = await request(app).get("/api/matches/match-2/balls?since=0");
    expect(match2Balls.status).toBe(200);
    expect(match2Balls.body.currentSeq).toBe(0);
    expect(match2Balls.body.balls).toEqual([]);
  });

  it("returns 404 MATCH_NOT_FOUND for unknown and unregistered ids and creates nothing", async () => {
    const unregistered = await request(app).get("/api/matches/match-2");
    expect(unregistered.status).toBe(404);
    expect(unregistered.body).toEqual({
      error: { code: "MATCH_NOT_FOUND", message: "Match not found" }
    });
    expect(await Match.findById("match-2")).toBeNull();

    config.matchCount = 3;
    await ensureRegisteredMatches();
    for (const id of ["match-4", "no-such-match"]) {
      const res = await request(app).get(`/api/matches/${id}`);
      expect(res.status).toBe(404);
      expect(res.body).toEqual({
        error: { code: "MATCH_NOT_FOUND", message: "Match not found" }
      });
      const balls = await request(app).get(`/api/matches/${id}/balls?since=0`);
      expect(balls.status).toBe(404);
      expect(balls.body.error.code).toBe("MATCH_NOT_FOUND");
      expect(await Match.findById(id)).toBeNull();
    }
    expect(await Match.countDocuments({})).toBe(3);
  });

  it("advances only the requested match on admin simulate", async () => {
    config.matchCount = 3;
    await ensureRegisteredMatches();

    const res = await request(app)
      .post("/api/matches/match-2/simulate")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({});
    expect(res.status).toBe(200);
    expect(res.body.action).toBe("ball");
    expect(res.body.match.id).toBe("match-2");
    expect(res.body.match.currentSeq).toBe(1);
    expect(res.body.ball.matchId).toBe("match-2");
    expect(res.body.ball.seq).toBe(1);

    expect((await Match.findById("demo")).currentSeq).toBe(0);
    expect((await Match.findById("match-3")).currentSeq).toBe(0);
    expect(await Ball.countDocuments({ matchId: "demo" })).toBe(0);
    expect(await Ball.countDocuments({ matchId: "match-2" })).toBe(1);
    expect(await Ball.countDocuments({ matchId: "match-3" })).toBe(0);

    const unknown = await request(app)
      .post("/api/matches/match-4/simulate")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({});
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe("MATCH_NOT_FOUND");
    expect(await Match.findById("match-4")).toBeNull();
  });
});

describe("S9 matches API v2", () => {
  it("lists demo only with paused at count 1 and keeps paused off the single-match view", async () => {
    const list = await request(app).get("/api/matches");
    expect(list.status).toBe(200);
    expect(Object.keys(list.body)).toEqual(["matches"]);
    expect(list.body.matches).toHaveLength(1);
    expect(list.body.matches.map((match) => match.id)).toEqual(["demo"]);
    expect(sortedKeys(list.body.matches[0])).toEqual(MATCH_LIST_KEYS);
    expect(sortedKeys(list.body.matches[0].score)).toEqual(SCORE_KEYS);
    expect(list.body.matches[0].paused).toBe(false);
    expect(list.body.matches[0].status).toBe("live");
    expect(await Match.countDocuments({})).toBe(1);
    expect(await Match.findById("match-2")).toBeNull();
    expect(await Match.findById("match-3")).toBeNull();

    await setMatchPaused("demo", true);
    const pausedList = await request(app).get("/api/matches");
    expect(pausedList.status).toBe(200);
    expect(pausedList.body.matches).toHaveLength(1);
    expect(pausedList.body.matches[0].id).toBe("demo");
    expect(pausedList.body.matches[0].paused).toBe(true);
    expect(pausedList.body.matches[0].status).toBe("live");

    const one = await request(app).get("/api/matches/demo");
    expect(one.status).toBe(200);
    expect(sortedKeys(one.body.match)).toEqual(MATCH_VIEW_KEYS);
    expect(one.body.match.paused).toBeUndefined();
    expect(one.body.match.status).toBe("live");

    const direct = matchView(await Match.findById("demo"));
    expect(sortedKeys(direct)).toEqual(MATCH_VIEW_KEYS);
    expect(direct.paused).toBeUndefined();
  });

  it("reports paused true and false per match in the list at count 3", async () => {
    config.matchCount = 3;
    await ensureRegisteredMatches();
    await setMatchPaused("demo", true);
    await setMatchPaused("match-3", true);

    const list = await request(app).get("/api/matches");
    expect(list.status).toBe(200);
    expect(list.body.matches.map((match) => match.id)).toEqual(["demo", "match-2", "match-3"]);
    expect(list.body.matches.map((match) => match.paused)).toEqual([true, false, true]);
    expect(list.body.matches.map((match) => match.status)).toEqual(["live", "live", "live"]);
    for (const match of list.body.matches) {
      expect(sortedKeys(match)).toEqual(MATCH_LIST_KEYS);
      expect(sortedKeys(match.score)).toEqual(SCORE_KEYS);
      expect(typeof match.paused).toBe("boolean");
    }

    await setMatchPaused("demo", false);
    await setMatchPaused("match-2", true);
    const flipped = await request(app).get("/api/matches");
    expect(flipped.status).toBe(200);
    expect(flipped.body.matches.map((match) => match.id)).toEqual(["demo", "match-2", "match-3"]);
    expect(flipped.body.matches.map((match) => match.paused)).toEqual([false, true, true]);

    const one = await request(app).get("/api/matches/match-3");
    expect(one.status).toBe(200);
    expect(sortedKeys(one.body.match)).toEqual(MATCH_VIEW_KEYS);
    expect(one.body.match.paused).toBeUndefined();
  });

  it("keeps registry order and per-match status fields regardless of seeding order", async () => {
    config.matchCount = 3;
    await ensureMatch("match-3");
    await ensureMatch("demo");
    await ensureMatch("match-2");
    await Match.updateOne({ _id: "match-2" }, { $set: { status: "innings_break" } });
    await simulateOneBallForMatch("match-3", four);

    const list = await request(app).get("/api/matches");
    expect(list.status).toBe(200);
    expect(list.body.matches.map((match) => match.id)).toEqual(["demo", "match-2", "match-3"]);
    expect(list.body.matches.map((match) => match.status)).toEqual([
      "live",
      "innings_break",
      "live"
    ]);
    expect(list.body.matches.map((match) => match.paused)).toEqual([false, false, false]);
    expect(list.body.matches.map((match) => match.matchNumber)).toEqual([1, 1, 1]);
    expect(list.body.matches.map((match) => match.currentSeq)).toEqual([0, 0, 1]);
    expect(list.body.matches.map((match) => match.score.runs)).toEqual([0, 0, 4]);
    expect(list.body.matches.map((match) => match.teams.map((team) => team.code))).toEqual([
      ["MUM", "DEL"],
      ["BLR", "HYD"],
      ["KOL", "JAI"]
    ]);
    for (const match of list.body.matches) {
      expect(sortedKeys(match)).toEqual(MATCH_LIST_KEYS);
      expect(match.result).toBeNull();
    }
  });

  it("reflects a shared-store pause in the list without any local pause set", async () => {
    config.matchCount = 3;
    await ensureRegisteredMatches();
    const store = await installSharedPauseStore();
    expect(MATCH_IDS.map((matchId) => isMatchPaused(matchId))).toEqual([false, false, false]);

    await store.set(pausedKey("match-2"), "1");
    expect(isMatchPaused("match-2")).toBe(false);

    const list = await request(app).get("/api/matches");
    expect(list.status).toBe(200);
    expect(list.body.matches.map((match) => match.id)).toEqual(["demo", "match-2", "match-3"]);
    expect(list.body.matches.map((match) => match.paused)).toEqual([false, true, false]);
    expect(list.body.matches.map((match) => match.status)).toEqual(["live", "live", "live"]);
    for (const match of list.body.matches) {
      expect(sortedKeys(match)).toEqual(MATCH_LIST_KEYS);
    }
    expect(isMatchPaused("match-2")).toBe(true);
    expect(isMatchPaused("demo")).toBe(false);
    expect(isMatchPaused("match-3")).toBe(false);
    expect(await store.get(pausedKey("match-2"))).toBe("1");
    expect(await store.get(pausedKey("demo"))).toBeNull();
    expect(await store.get(pausedKey("match-3"))).toBeNull();

    await store.del(pausedKey("match-2"));
    expect(isMatchPaused("match-2")).toBe(true);
    const cleared = await request(app).get("/api/matches");
    expect(cleared.status).toBe(200);
    expect(cleared.body.matches.map((match) => match.paused)).toEqual([false, false, false]);
    expect(isMatchPaused("match-2")).toBe(false);
  });

  it("reports paused true on an admin ball when the shared key was set externally", async () => {
    config.matchCount = 3;
    await ensureRegisteredMatches();
    const store = await installSharedPauseStore();

    await store.set(pausedKey("match-3"), "1");
    expect(isMatchPaused("match-3")).toBe(false);

    const res = await request(app)
      .post("/api/matches/match-3/simulate")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ action: "ball" });
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual(["action", "ball", "match", "paused"]);
    expect(res.body.action).toBe("ball");
    expect(res.body.paused).toBe(true);
    expect(res.body.match.id).toBe("match-3");
    expect(sortedKeys(res.body.match)).toEqual(MATCH_VIEW_KEYS);
    expect(res.body.match.paused).toBeUndefined();
    expect(res.body.match.currentSeq).toBe(1);
    expect(res.body.ball.matchId).toBe("match-3");
    expect(res.body.ball.seq).toBe(1);
    expect(isMatchPaused("match-3")).toBe(true);
    expect(isMatchPaused("demo")).toBe(false);
    expect(isMatchPaused("match-2")).toBe(false);
    expect((await Match.findById("demo")).currentSeq).toBe(0);
    expect((await Match.findById("match-2")).currentSeq).toBe(0);
    expect(await store.get(pausedKey("match-3"))).toBe("1");

    const list = await request(app).get("/api/matches");
    expect(list.status).toBe(200);
    expect(list.body.matches.map((match) => match.paused)).toEqual([false, false, true]);
  });
});

describe("S7 websocket rooms", () => {
  let wsServer;
  let wsHub;
  let wsBaseUrl;

  beforeAll(async () => {
    wsServer = http.createServer(app);
    wsHub = createHub({ bus: null });
    wsHub.attachHub(wsServer);
    setBallPublisher(wsHub.publishBall);
    await new Promise((resolve) => wsServer.listen(0, "127.0.0.1", resolve));
    wsBaseUrl = `ws://127.0.0.1:${wsServer.address().port}`;
  });

  afterAll(async () => {
    setBallPublisher(publishBall);
    for (const ws of sockets.splice(0)) ws.terminate();
    wsHub.close();
    await new Promise((resolve) => wsServer.close(resolve));
  });

  it("isolates live balls between the match-2 and match-3 rooms", async () => {
    config.matchCount = 3;
    await ensureRegisteredMatches();

    const snapshotClient = connect("matchId=match-2", wsBaseUrl);
    await waitFor(
      () => snapshotClient.messages.some((message) => message.type === "caught_up"),
      "match-2 snapshot client to catch up"
    );
    expect(snapshotClient.messages[0].type).toBe("snapshot");
    expect(snapshotClient.messages[0].seq).toBe(0);
    expect(snapshotClient.messages[0].match.id).toBe("match-2");
    expect(snapshotClient.messages[0].match.teams.map((team) => team.code)).toEqual(["BLR", "HYD"]);
    snapshotClient.ws.terminate();

    const match2Client = connect("matchId=match-2&since=0", wsBaseUrl);
    const match3Client = connect("matchId=match-3&since=0", wsBaseUrl);
    await waitFor(
      () => [match2Client, match3Client].every(
        (client) => client.messages.some((message) => message.type === "caught_up")
      ),
      "both room clients to catch up"
    );
    expect(ballMessages(match2Client)).toEqual([]);
    expect(ballMessages(match3Client)).toEqual([]);

    await simulateOneBallForMatch("match-2", single);
    await waitFor(() => ballMessages(match2Client).length === 1, "match-2 client to receive its ball");
    await sleep(250);
    expect(ballMessages(match3Client)).toEqual([]);
    expect(ballMessages(match2Client)[0].matchId).toBe("match-2");
    expect(ballMessages(match2Client)[0].seq).toBe(1);
    expect(ballMessages(match2Client)[0].match.id).toBe("match-2");
    expect(ballMessages(match2Client)[0].match.teams.map((team) => team.code)).toEqual(["BLR", "HYD"]);

    await simulateOneBallForMatch("match-3", four);
    await waitFor(() => ballMessages(match3Client).length === 1, "match-3 client to receive its ball");
    await sleep(250);
    expect(ballMessages(match2Client)).toHaveLength(1);
    expect(ballMessages(match3Client)[0].matchId).toBe("match-3");
    expect(ballMessages(match3Client)[0].seq).toBe(1);
    expect(ballMessages(match3Client)[0].match.id).toBe("match-3");
    expect(ballMessages(match3Client)[0].match.teams.map((team) => team.code)).toEqual(["KOL", "JAI"]);
    expect(ballMessages(match3Client)[0].match.score.runs).toBe(4);
  });

  it("closes unregistered and unknown websocket matches with 4404 and creates nothing", async () => {
    const unregistered = connect("matchId=match-2&since=0", wsBaseUrl);
    await waitFor(() => unregistered.closeCode !== null, "unregistered socket to close");
    expect(unregistered.closeCode).toBe(4404);
    const unregisteredError = unregistered.messages.find((message) => message.type === "error");
    expect(unregisteredError).toBeDefined();
    expect(unregisteredError.error.code).toBe("MATCH_NOT_FOUND");
    expect(ballMessages(unregistered)).toEqual([]);
    expect(await Match.findById("match-2")).toBeNull();

    config.matchCount = 3;
    await ensureRegisteredMatches();
    const unknown = connect("matchId=match-4&since=0", wsBaseUrl);
    await waitFor(() => unknown.closeCode !== null, "unknown socket to close");
    expect(unknown.closeCode).toBe(4404);
    const unknownError = unknown.messages.find((message) => message.type === "error");
    expect(unknownError).toBeDefined();
    expect(unknownError.error.code).toBe("MATCH_NOT_FOUND");
    expect(await Match.findById("match-4")).toBeNull();
    expect(await Match.countDocuments({})).toBe(3);
  });

  it("hides seeded matches on downgrade to count 1 and restores them with seq intact at count 3", async () => {
    config.matchCount = 3;
    await ensureRegisteredMatches();
    await simulateOneBallForMatch("match-2", four);
    expect((await Match.findById("match-2")).currentSeq).toBe(1);

    config.matchCount = 1;
    expect(await ensureMatch("match-2")).toBeNull();
    expect(await ensureMatch("match-3")).toBeNull();

    const list = await request(app).get("/api/matches");
    expect(list.status).toBe(200);
    expect(list.body.matches.map((match) => match.id)).toEqual(["demo"]);

    const one = await request(app).get("/api/matches/match-2");
    expect(one.status).toBe(404);
    expect(one.body).toEqual({
      error: { code: "MATCH_NOT_FOUND", message: "Match not found" }
    });

    const balls = await request(app).get("/api/matches/match-2/balls?since=0");
    expect(balls.status).toBe(404);
    expect(balls.body.error.code).toBe("MATCH_NOT_FOUND");

    const chat = await request(app).get("/api/matches/match-2/chat");
    expect(chat.status).toBe(404);
    expect(chat.body.error.code).toBe("MATCH_NOT_FOUND");

    const leaderboard = await request(app).get("/api/matches/match-2/leaderboard");
    expect(leaderboard.status).toBe(404);
    expect(leaderboard.body.error.code).toBe("MATCH_NOT_FOUND");

    const ask = await request(app)
      .post("/api/matches/match-2/ask")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ question: "Who is batting?" });
    expect(ask.status).toBe(404);
    expect(ask.body.error.code).toBe("MATCH_NOT_FOUND");

    const simulate = await request(app)
      .post("/api/matches/match-2/simulate")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({});
    expect(simulate.status).toBe(404);
    expect(simulate.body.error.code).toBe("MATCH_NOT_FOUND");

    const downgraded = connect("matchId=match-2&since=0", wsBaseUrl);
    await waitFor(() => downgraded.closeCode !== null, "downgraded socket to close");
    expect(downgraded.closeCode).toBe(4404);
    const downgradedError = downgraded.messages.find((message) => message.type === "error");
    expect(downgradedError).toBeDefined();
    expect(downgradedError.error.code).toBe("MATCH_NOT_FOUND");
    expect(ballMessages(downgraded)).toEqual([]);

    const persisted = await Match.findById("match-2");
    expect(persisted).not.toBeNull();
    expect(persisted.currentSeq).toBe(1);
    expect(persisted.innings.runs).toBe(4);
    expect(await Match.countDocuments({})).toBe(3);
    expect(await Ball.countDocuments({ matchId: "match-2" })).toBe(1);

    config.matchCount = 3;
    const restoredList = await request(app).get("/api/matches");
    expect(restoredList.status).toBe(200);
    expect(restoredList.body.matches.map((match) => match.id)).toEqual(["demo", "match-2", "match-3"]);

    const restored = await request(app).get("/api/matches/match-2");
    expect(restored.status).toBe(200);
    expect(restored.body.match.id).toBe("match-2");
    expect(restored.body.match.currentSeq).toBe(1);
    expect(restored.body.match.score.runs).toBe(4);
    expect(restored.body.match.teams).toEqual([
      { code: "BLR", name: "Bengaluru Bolts" },
      { code: "HYD", name: "Hyderabad Hawks" }
    ]);
  });
});
