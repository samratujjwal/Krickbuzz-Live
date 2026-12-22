import http from "node:http";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import WebSocket from "ws";
import { createApp } from "../server/src/app.js";
import { config } from "../server/src/config.js";
import { connectDb, disconnectDb } from "../server/src/db.js";
import { ensureDemoMatch, simulateOneBallForMatch } from "../server/src/engine/simulator.js";
import { signToken } from "../server/src/middleware/auth.js";
import { Ball, CaptainPick, Counter, Match, Prediction, User } from "../server/src/models.js";
import { attachHub, createHub } from "../server/src/realtime/hub.js";
import {
  captainBonusForBalls,
  captainLockState,
  flushPendingCaptainBonuses,
  istDayKey,
  saveCaptainPick,
  scoreCaptainBonuses
} from "../server/src/services/captain.js";
import { leaderboardData, scoreOver } from "../server/src/services/predictions.js";
import PredictCard from "../client/src/components/PredictCard.jsx";
import Leaderboard from "../client/src/components/Leaderboard.jsx";

globalThis.React = React;

const app = createApp();
let server;
let wsBase;
let userCounter = 0;
let ballSeq = 500000;
const sockets = [];

async function resetAll() {
  await Promise.all([
    User.deleteMany({}),
    Match.deleteMany({}),
    Ball.deleteMany({}),
    Counter.deleteMany({}),
    Prediction.deleteMany({}),
    CaptainPick.deleteMany({})
  ]);
  await ensureDemoMatch();
}

async function setMatch({ matchNumber = 1, status = "live", innings = 1, legalBalls = 0 } = {}) {
  await Match.updateOne(
    { _id: "demo" },
    {
      $set: {
        matchNumber,
        status,
        breakTicksLeft: 0,
        result: null,
        currentSeq: 0,
        firstInningsScore: null,
        firstInnings: null,
        pendingResult: null,
        pendingSummaries: [],
        "innings.number": innings,
        "innings.legalBalls": legalBalls,
        "innings.runs": 0,
        "innings.wickets": 0,
        "innings.target": innings === 2 ? 100 : null
      }
    }
  );
  return Match.findById("demo").lean();
}

async function makeUser(name, totalPoints = 0, previousRank = null) {
  userCounter += 1;
  const user = await User.create({
    name,
    email: `cap-adv-${userCounter}@example.com`,
    passwordHash: "unused-hash",
    role: "fan",
    totalPoints,
    previousRank,
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, userCounter, 0)),
    updatedAt: new Date(Date.UTC(2026, 0, 1, 0, userCounter, 0))
  });
  return { user, token: signToken(user), id: user._id.toString() };
}

function postCaptain(token, body, matchId = "demo") {
  const req = request(app).post(`/api/matches/${matchId}/captain`);
  if (token) req.set("Authorization", `Bearer ${token}`);
  return req.send(body);
}

function getCaptain(token, matchId = "demo") {
  const req = request(app).get(`/api/matches/${matchId}/captain`);
  if (token) req.set("Authorization", `Bearer ${token}`);
  return req;
}

async function seedPick(userId, matchNumber, player, teamCode, extra = {}) {
  return CaptainPick.create({
    userId,
    matchId: "demo",
    matchNumber,
    dayKey: istDayKey(),
    player,
    teamCode,
    status: "open",
    ...extra
  });
}

async function seedBall(overrides = {}) {
  ballSeq += 1;
  return Ball.create({
    matchId: "demo",
    matchNumber: 1,
    seq: ballSeq,
    innings: 1,
    over: 1,
    ballInOver: 1,
    legal: true,
    runs: 0,
    batRuns: 0,
    extraType: "none",
    extraRuns: 0,
    wicket: false,
    batter: "Aarav Shah",
    bowler: "Kabir Singh",
    commentary: "seeded",
    scoreAfter: { runs: 0, wickets: 0, legalBalls: 1 },
    ...overrides
  });
}

function sortedKeys(value) {
  return Object.keys(value).sort();
}

function waitFor(predicate, timeoutMs = 10000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const timer = setInterval(() => {
      if (predicate()) {
        clearInterval(timer);
        resolve();
      } else if (Date.now() - started > timeoutMs) {
        clearInterval(timer);
        reject(new Error("Timed out waiting for WebSocket messages"));
      }
    }, 10);
  });
}

function connectWs(matchId = "demo") {
  const ws = new WebSocket(`${wsBase}/ws?matchId=${matchId}&since=999999999`);
  sockets.push(ws);
  const messages = [];
  ws.on("message", (data) => messages.push(JSON.parse(data.toString())));
  return { ws, messages };
}

beforeAll(async () => {
  await connectDb(process.env.TEST_MONGODB_URI || "");
  await CaptainPick.syncIndexes();
  await resetAll();
  server = http.createServer(createApp());
  attachHub(server);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  wsBase = `ws://127.0.0.1:${server.address().port}`;
}, 180000);

afterAll(async () => {
  for (const ws of sockets) ws.terminate();
  await new Promise((resolve) => server.close(resolve));
  await disconnectDb();
}, 60000);

describe("captain lock rule unit boundaries", () => {
  it("maps every legalBalls boundary to the exact over and lock state", () => {
    const at = (legalBalls) => captainLockState({
      status: "live",
      innings: { number: 1, legalBalls }
    });
    const table = [
      [0, 1, false], [5, 1, false], [6, 2, false], [11, 2, false],
      [12, 3, false], [17, 3, false], [18, 4, false], [23, 4, false],
      [24, 5, true], [25, 5, true], [29, 5, true], [30, 6, true],
      [119, 20, true], [120, 21, true]
    ];
    for (const [legalBalls, over, locked] of table) {
      expect(at(legalBalls)).toMatchObject({ over, locked, innings: 1, lockInnings: 1, lockOver: 5 });
    }
  });

  it("locks innings 2, break into innings 2 and completed, opens break before a new match", () => {
    const state = (status, number, legalBalls) => captainLockState({
      status,
      innings: { number, legalBalls }
    }).locked;
    expect(state("live", 2, 0)).toBe(true);
    expect(state("innings_break", 2, 0)).toBe(true);
    expect(state("innings_break", 1, 0)).toBe(false);
    expect(state("innings_break", 1, 23)).toBe(false);
    expect(state("innings_break", 1, 24)).toBe(true);
    expect(state("completed", 1, 0)).toBe(true);
    expect(state("completed", 2, 0)).toBe(true);
    expect(captainLockState(null).locked).toBe(true);
    expect(captainLockState(undefined).locked).toBe(true);
  });
});

describe("captain pick API adversarial matrix", () => {
  beforeEach(async () => {
    await resetAll();
    await setMatch();
  });

  it("rejects missing, garbage and deleted-user tokens on POST but serves guests on GET", async () => {
    const fan = await makeUser("Auth Fan");
    expect((await postCaptain(null, { player: "Aarav Shah" })).status).toBe(401);
    const garbage = await postCaptain("not-a-token", { player: "Aarav Shah" });
    expect(garbage.status).toBe(401);
    expect(garbage.body.error.code).toBe("UNAUTHORIZED");
    await User.deleteOne({ _id: fan.id });
    expect((await postCaptain(fan.token, { player: "Aarav Shah" })).status).toBe(401);
    const guest = await getCaptain("not-a-token");
    expect(guest.status).toBe(200);
    expect(guest.body.captain).toBeNull();
    expect(guest.body.squads).toHaveLength(2);
    expect(await CaptainPick.countDocuments({})).toBe(0);
  });

  it("returns 404 MATCH_NOT_FOUND before body validation and for unregistered matches", async () => {
    const fan = await makeUser("Unknown Fan");
    const unknown = await postCaptain(fan.token, {}, "nope");
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe("MATCH_NOT_FOUND");
    expect((await getCaptain(null, "nope")).status).toBe(404);
    expect((await postCaptain(fan.token, { player: "Aarav Shah" }, "match-2")).status).toBe(config.matchCount >= 2 ? 422 : 404);
    const unauthUnknown = await postCaptain(null, { player: "Aarav Shah" }, "nope");
    expect(unauthUnknown.status).toBe(401);
  });

  it("rejects every malformed or out-of-squad player shape with 422 and creates nothing", async () => {
    const fan = await makeUser("Validation Fan");
    const bodies = [
      {},
      { player: "" },
      { player: "   " },
      { player: null },
      { player: 42 },
      { player: ["Aarav Shah"] },
      { player: { name: "Aarav Shah" } },
      { playerName: "" },
      { player: "Aarav" },
      { player: "Shah" },
      { player: "Aarav Shah Jr" },
      { player: "Aarush Bhatt" },
      { player: "Faizan Ahmed" },
      { player: "Nobody Here" },
      { player: "x".repeat(81) }
    ];
    for (const body of bodies) {
      const res = await postCaptain(fan.token, body);
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    }
    expect(await CaptainPick.countDocuments({})).toBe(0);
  });

  it("accepts the playerName alias and canonicalises case and internal whitespace", async () => {
    const fan = await makeUser("Alias Fan");
    const alias = await postCaptain(fan.token, { playerName: "  kabir   SINGH " });
    expect(alias.status).toBe(201);
    expect(alias.body.captain.player).toBe("Kabir Singh");
    expect(alias.body.captain.teamCode).toBe("DEL");
    const tabbed = await postCaptain(fan.token, { player: "\tAARAV\t\tshah\n" });
    expect(tabbed.status).toBe(200);
    expect(tabbed.body.captain.player).toBe("Aarav Shah");
    expect(tabbed.body.captain.id).toBe(alias.body.captain.id);
    const both = await postCaptain(fan.token, { player: "Rohan Verma", playerName: "Kabir Singh" });
    expect(both.status).toBe(200);
    expect(both.body.captain.player).toBe("Rohan Verma");
    const extra = await postCaptain(fan.token, { player: "Rohan Verma", bonusPoints: 9999, status: "scored" });
    expect(extra.status).toBe(200);
    expect(extra.body.captain.bonusPoints).toBeNull();
    expect(extra.body.captain.status).toBe("open");
    expect(await CaptainPick.countDocuments({ userId: fan.id })).toBe(1);
  });

  it("creates once, changes in place, re-picks idempotently and isolates other fans", async () => {
    const fanA = await makeUser("Fan A");
    const fanB = await makeUser("Fan B");
    const created = await postCaptain(fanA.token, { player: "Aarav Shah" });
    expect(created.status).toBe(201);
    expect(created.body.locked).toBe(false);
    const again = await postCaptain(fanA.token, { player: "Aarav Shah" });
    expect(again.status).toBe(200);
    expect(again.body.captain.id).toBe(created.body.captain.id);
    const changed = await postCaptain(fanA.token, { player: "Veer Saxena" });
    expect(changed.status).toBe(200);
    expect(changed.body.captain.id).toBe(created.body.captain.id);
    expect(changed.body.captain.player).toBe("Veer Saxena");
    const other = await postCaptain(fanB.token, { player: "Veer Saxena" });
    expect(other.status).toBe(201);
    expect(other.body.captain.id).not.toBe(created.body.captain.id);
    expect(await CaptainPick.countDocuments({ matchId: "demo", matchNumber: 1 })).toBe(2);
    const stateB = await getCaptain(fanB.token);
    expect(stateB.body.captain.player).toBe("Veer Saxena");
    const guest = await getCaptain(null);
    expect(guest.body.captain).toBeNull();
  });

  it("keeps picks open at legalBalls 23 and locks exactly at 24 without mutating the pick", async () => {
    const fan = await makeUser("Boundary Fan");
    await postCaptain(fan.token, { player: "Aarav Shah" });
    await setMatch({ legalBalls: 23 });
    const open = await postCaptain(fan.token, { player: "Kabir Singh" });
    expect(open.status).toBe(200);
    const openState = await getCaptain(fan.token);
    expect(openState.body.locked).toBe(false);
    expect(openState.body.current).toEqual({ innings: 1, over: 4 });
    await setMatch({ legalBalls: 24 });
    const locked = await postCaptain(fan.token, { player: "Aarav Shah" });
    expect(locked.status).toBe(423);
    expect(locked.body.error.code).toBe("CAPTAIN_LOCKED");
    expect(locked.body.locked).toBe(true);
    expect(locked.body.captain.player).toBe("Kabir Singh");
    const lockedState = await getCaptain(fan.token);
    expect(lockedState.body.locked).toBe(true);
    expect(lockedState.body.current).toEqual({ innings: 1, over: 5 });
    const stored = await CaptainPick.findOne({ userId: fan.id }).lean();
    expect(stored.player).toBe("Kabir Singh");
    const lateFan = await makeUser("Late Fan");
    const late = await postCaptain(lateFan.token, { player: "Aarav Shah" });
    expect(late.status).toBe(423);
    expect(late.body.captain).toBeNull();
    expect(await CaptainPick.countDocuments({ userId: lateFan.id })).toBe(0);
  });

  it("locks innings 2, break into innings 2 and completed, opens break before a new match", async () => {
    const fan = await makeUser("Phase Fan");
    await setMatch({ innings: 2, legalBalls: 0 });
    expect((await postCaptain(fan.token, { player: "Aarav Shah" })).status).toBe(423);
    await setMatch({ status: "innings_break", innings: 2, legalBalls: 0 });
    expect((await postCaptain(fan.token, { player: "Aarav Shah" })).status).toBe(423);
    await setMatch({ status: "completed", innings: 1, legalBalls: 0 });
    expect((await postCaptain(fan.token, { player: "Aarav Shah" })).status).toBe(423);
    await setMatch({ status: "innings_break", innings: 1, legalBalls: 0, matchNumber: 2 });
    const fresh = await postCaptain(fan.token, { player: "Aarav Shah" });
    expect(fresh.status).toBe(201);
    expect(fresh.body.captain.matchNumber).toBe(2);
  });

  it("locks an already-scored pick even when the match state looks open again", async () => {
    const fan = await makeUser("Scored Fan", 31);
    await seedPick(fan.id, 1, "Kabir Singh", "DEL", {
      status: "scored",
      captainRuns: 11,
      captainWickets: 1,
      bonusPoints: 31,
      scoredAt: new Date()
    });
    await setMatch({ innings: 1, legalBalls: 0 });
    const res = await postCaptain(fan.token, { player: "Aarav Shah" });
    expect(res.status).toBe(423);
    expect(res.body.error.code).toBe("CAPTAIN_LOCKED");
    expect(res.body.captain.player).toBe("Kabir Singh");
    expect(res.body.captain.bonusPoints).toBe(31);
    const state = await getCaptain(fan.token);
    expect(state.body.locked).toBe(true);
    const me = await request(app)
      .get("/api/matches/demo/predictions/me")
      .set("Authorization", `Bearer ${fan.token}`);
    expect(me.body.captainLocked).toBe(true);
    expect(me.body.captain.player).toBe("Kabir Singh");
    const stored = await CaptainPick.findOne({ userId: fan.id }).lean();
    expect(stored.player).toBe("Kabir Singh");
    expect(stored.bonusPoints).toBe(31);
  });

  it("allows a fresh pick on a new matchNumber the same day and preserves the scored pick", async () => {
    const fan = await makeUser("Fresh Fan", 20);
    const first = await postCaptain(fan.token, { player: "Aarav Shah" });
    expect(first.status).toBe(201);
    await seedBall({ matchNumber: 1, batRuns: 20, runs: 20, batter: "Aarav Shah" });
    const scored = await scoreCaptainBonuses("demo", 1);
    expect(scored.awardedPoints).toBe(20);
    await setMatch({ matchNumber: 2, status: "innings_break", innings: 1, legalBalls: 0 });
    const guestState = await getCaptain(null);
    expect(guestState.body.matchNumber).toBe(2);
    expect(guestState.body.captain).toBeNull();
    const fresh = await postCaptain(fan.token, { player: "Kabir Singh" });
    expect(fresh.status).toBe(201);
    expect(fresh.body.captain.id).not.toBe(first.body.captain.id);
    expect(fresh.body.captain.dayKey).toBe(first.body.captain.dayKey);
    const picks = await CaptainPick.find({ userId: fan.id }).sort({ matchNumber: 1 }).lean();
    expect(picks).toHaveLength(2);
    expect(picks[0]).toMatchObject({ matchNumber: 1, status: "scored", bonusPoints: 20 });
    expect(picks[1]).toMatchObject({ matchNumber: 2, status: "open", player: "Kabir Singh" });
    const board = await request(app)
      .get("/api/matches/demo/leaderboard")
      .set("Authorization", `Bearer ${fan.token}`);
    const row = board.body.leaderboard.find((entry) => entry.userId === fan.id);
    expect(row.captain).toMatchObject({ player: "Kabir Singh", status: "open", bonusPoints: null });
    expect(row.points).toBe(40);
  });

  it("enforces the unique index and survives concurrent picks with a single record", async () => {
    const fan = await makeUser("Race Fan");
    await seedPick(fan.id, 1, "Aarav Shah", "MUM");
    await expect(seedPick(fan.id, 1, "Kabir Singh", "DEL")).rejects.toMatchObject({ code: 11000 });
    await CaptainPick.deleteMany({});
    const players = ["Aarav Shah", "Kabir Singh", "Rohan Verma", "Arjun Malhotra", "Ishaan Rao"];
    const results = await Promise.all(players.map((player) => postCaptain(fan.token, { player })));
    expect(results.map((res) => res.status).sort()).toEqual([200, 200, 200, 200, 201]);
    expect(await CaptainPick.countDocuments({ userId: fan.id, matchId: "demo", matchNumber: 1 })).toBe(1);
    const stored = await CaptainPick.findOne({ userId: fan.id }).lean();
    expect(players).toContain(stored.player);
    expect(new Set(results.map((res) => res.body.captain.id)).size).toBe(1);
  });

  it("stores the IST dayKey across midnight without allowing a second pick for one matchNumber", async () => {
    expect(istDayKey(new Date("2026-12-31T18:29:59.000Z"))).toBe("2026-12-31");
    expect(istDayKey(new Date("2026-12-31T18:30:00.000Z"))).toBe("2027-01-01");
    expect(istDayKey(new Date("2026-06-15T00:00:00.000Z"))).toBe("2026-06-15");
    expect(istDayKey(new Date("2026-06-14T18:30:00.000Z"))).toBe("2026-06-15");
    const fan = await makeUser("Midnight Fan");
    const match = await Match.findById("demo").lean();
    const before = await saveCaptainPick({
      userId: fan.id,
      match,
      squadPlayer: { player: "Aarav Shah", teamCode: "MUM" },
      now: new Date("2026-12-22T18:29:00.000Z")
    });
    expect(before.created).toBe(true);
    expect(before.pick.dayKey).toBe("2026-12-22");
    const after = await saveCaptainPick({
      userId: fan.id,
      match,
      squadPlayer: { player: "Kabir Singh", teamCode: "DEL" },
      now: new Date("2026-12-22T18:31:00.000Z")
    });
    expect(after.created).toBe(false);
    expect(after.pick._id.toString()).toBe(before.pick._id.toString());
    expect(after.pick.player).toBe("Kabir Singh");
    expect(after.pick.dayKey).toBe("2026-12-23");
    expect(await CaptainPick.countDocuments({ userId: fan.id, matchNumber: 1 })).toBe(1);
  });

  it("isolates picks and squads per registered match and never scores another match pick", async () => {
    const fan = await makeUser("Multi Fan");
    config.matchCount = 3;
    try {
      const state = await getCaptain(fan.token, "match-2");
      expect(state.status).toBe(200);
      expect(state.body.squads.map((squad) => squad.code)).toEqual(["BLR", "HYD"]);
      expect(state.body.squads[0].players).toContain("Aarush Bhatt");
      const wrongSquad = await postCaptain(fan.token, { player: "Aarav Shah" }, "match-2");
      expect(wrongSquad.status).toBe(422);
      const demoPick = await postCaptain(fan.token, { player: "Aarav Shah" }, "demo");
      const secondPick = await postCaptain(fan.token, { player: "Aarush Bhatt" }, "match-2");
      expect(demoPick.status).toBe(201);
      expect(secondPick.status).toBe(201);
      await seedBall({ matchNumber: 1, batRuns: 9, runs: 9, batter: "Aarav Shah" });
      const result = await scoreCaptainBonuses("demo", 1);
      expect(result.scored).toBe(1);
      expect(result.awardedPoints).toBe(9);
      const other = await CaptainPick.findOne({ userId: fan.id, matchId: "match-2" }).lean();
      expect(other.status).toBe("open");
      expect(other.bonusPoints).toBeNull();
      const user = await User.findById(fan.id).lean();
      expect(user.totalPoints).toBe(9);
    } finally {
      config.matchCount = 1;
    }
  });
});

describe("captain bonus maths hand-checked", () => {
  it("counts runs only, wickets only, both, and zero for a captain who never appears", () => {
    const balls = [
      { batter: "Aarav Shah", bowler: "Kabir Singh", batRuns: 4, wicket: false },
      { batter: "Aarav Shah", bowler: "Kabir Singh", batRuns: 1, wicket: false },
      { batter: "Kabir Singh", bowler: "Rohan Verma", batRuns: 6, wicket: false },
      { batter: "Arjun Malhotra", bowler: "Rohan Verma", batRuns: 0, wicket: true },
      { batter: "Reyansh Gupta", bowler: "Rohan Verma", batRuns: 0, wicket: true },
      { batter: "Vihaan Sharma", bowler: "Rohan Verma", batRuns: 2, wicket: false }
    ];
    expect(captainBonusForBalls(balls, "Aarav Shah")).toEqual({
      captainRuns: 5, captainWickets: 0, bonusPoints: 5
    });
    expect(captainBonusForBalls(balls, "Rohan Verma")).toEqual({
      captainRuns: 0, captainWickets: 2, bonusPoints: 40
    });
    expect(captainBonusForBalls(balls, "Kabir Singh")).toEqual({
      captainRuns: 6, captainWickets: 0, bonusPoints: 6
    });
    expect(captainBonusForBalls(balls, "Yash Thakur")).toEqual({
      captainRuns: 0, captainWickets: 0, bonusPoints: 0
    });
    expect(captainBonusForBalls(null, "Aarav Shah").bonusPoints).toBe(0);
    expect(captainBonusForBalls(undefined, "Aarav Shah").bonusPoints).toBe(0);
  });

  it("excludes extras from captain runs and handles wide, no-ball and wicket-ball runs", () => {
    const balls = [
      { batter: "Aarav Shah", bowler: "Kabir Singh", batRuns: 0, runs: 1, extraType: "wide", extraRuns: 1, wicket: false },
      { batter: "Aarav Shah", bowler: "Kabir Singh", batRuns: 2, runs: 3, extraType: "noball", extraRuns: 1, wicket: false },
      { batter: "Aarav Shah", bowler: "Kabir Singh", batRuns: 0, runs: 1, extraType: "noball", extraRuns: 1, wicket: false },
      { batter: "Aarav Shah", bowler: "Kabir Singh", batRuns: 3, runs: 3, extraType: "none", extraRuns: 0, wicket: true },
      { batter: "Kabir Singh", bowler: "Aarav Shah", batRuns: 0, runs: 1, extraType: "wide", extraRuns: 1, wicket: false },
      { batter: "Kabir Singh", bowler: "Aarav Shah", batRuns: 4, runs: 5, extraType: "noball", extraRuns: 1, wicket: false },
      { batter: "Arjun Malhotra", bowler: "Aarav Shah", batRuns: 0, runs: 0, extraType: "none", extraRuns: 0, wicket: true }
    ];
    expect(captainBonusForBalls(balls, "Aarav Shah")).toEqual({
      captainRuns: 5, captainWickets: 1, bonusPoints: 25
    });
    expect(captainBonusForBalls(balls, "Kabir Singh")).toEqual({
      captainRuns: 4, captainWickets: 1, bonusPoints: 24
    });
  });
});

describe("captain bonus scoring adversarial", () => {
  beforeEach(async () => {
    await resetAll();
    await setMatch({ matchNumber: 7, innings: 2, legalBalls: 60 });
  });

  it("scores exact stored-ball bonuses, ignores other matches, and leaves no-captain fans untouched", async () => {
    const fanA = await makeUser("Bonus A", 10);
    const fanB = await makeUser("Bonus B", 10);
    const fanC = await makeUser("Bonus C", 10);
    const noCaptain = await makeUser("Bonus None", 10);
    await seedPick(fanA.id, 7, "Aarav Shah", "MUM");
    await seedPick(fanB.id, 7, "Aarav Shah", "MUM");
    await seedPick(fanC.id, 7, "Veer Saxena", "DEL");
    const prediction = await Prediction.create({
      userId: fanA.id, matchId: "demo", matchNumber: 7, innings: 1, over: 1,
      bucket: "11+", runsScored: 14, points: 10, status: "scored"
    });
    await seedBall({ matchNumber: 7, batRuns: 4, runs: 4, batter: "Aarav Shah", bowler: "Kabir Singh" });
    await seedBall({ matchNumber: 7, batRuns: 0, runs: 1, extraType: "wide", extraRuns: 1, legal: false, batter: "Aarav Shah", bowler: "Kabir Singh" });
    await seedBall({ matchNumber: 7, batRuns: 2, runs: 3, extraType: "noball", extraRuns: 1, legal: false, batter: "Aarav Shah", bowler: "Kabir Singh" });
    await seedBall({ matchNumber: 7, innings: 2, batRuns: 0, runs: 0, wicket: true, batter: "Kabir Singh", bowler: "Aarav Shah" });
    await seedBall({ matchNumber: 7, innings: 2, batRuns: 7, runs: 7, batter: "Veer Saxena", bowler: "Yash Thakur" });
    await seedBall({ matchNumber: 7, innings: 1, batRuns: 0, runs: 0, wicket: true, batter: "Rohan Verma", bowler: "Veer Saxena" });
    await seedBall({ matchNumber: 7, innings: 1, batRuns: 0, runs: 0, wicket: true, batter: "Ishaan Rao", bowler: "Veer Saxena" });
    await seedBall({ matchNumber: 8, batRuns: 99, runs: 99, batter: "Aarav Shah", bowler: "Kabir Singh" });
    await seedBall({ matchId: "match-2", matchNumber: 7, batRuns: 99, runs: 99, batter: "Aarav Shah", bowler: "Kabir Singh" });
    await seedBall({ matchNumber: 7, batRuns: 0, runs: 0, wicket: true, batter: "Dev Patel", bowler: "Kabir Singh" });
    const result = await scoreCaptainBonuses("demo", 7);
    expect(result.scored).toBe(3);
    expect(result.awardedPoints).toBe(26 + 26 + 47);
    const byUser = Object.fromEntries(result.awards.map((award) => [award.userId, award]));
    expect(byUser[fanA.id]).toMatchObject({ captainRuns: 6, captainWickets: 1, bonusPoints: 26 });
    expect(byUser[fanB.id]).toMatchObject({ captainRuns: 6, captainWickets: 1, bonusPoints: 26 });
    expect(byUser[fanC.id]).toMatchObject({ captainRuns: 7, captainWickets: 2, bonusPoints: 47 });
    const totals = {};
    for (const fan of [fanA, fanB, fanC, noCaptain]) {
      totals[fan.id] = (await User.findById(fan.id).lean()).totalPoints;
    }
    expect(totals[fanA.id]).toBe(36);
    expect(totals[fanB.id]).toBe(36);
    expect(totals[fanC.id]).toBe(57);
    expect(totals[noCaptain.id]).toBe(10);
    const untouched = await Prediction.findById(prediction._id).lean();
    expect(untouched.points).toBe(10);
    expect(untouched.status).toBe("scored");
  });

  it("scores a never-batted never-bowled captain as zero without erasing prior movement", async () => {
    const leader = await makeUser("Zero Leader", 50, 2);
    const fan = await makeUser("Zero Fan", 40, 1);
    await seedPick(fan.id, 7, "Yash Thakur", "MUM");
    await seedBall({ matchNumber: 7, batRuns: 4, runs: 4, batter: "Aarav Shah", bowler: "Kabir Singh" });
    const result = await scoreCaptainBonuses("demo", 7);
    expect(result).toMatchObject({ scored: 1, awardedPoints: 0 });
    expect(result.awards[0]).toMatchObject({ captainRuns: 0, captainWickets: 0, bonusPoints: 0 });
    const pick = await CaptainPick.findOne({ userId: fan.id }).lean();
    expect(pick.status).toBe("scored");
    expect(pick.bonusPoints).toBe(0);
    expect(pick.scoredAt).not.toBeNull();
    expect((await User.findById(leader.id).lean()).previousRank).toBe(2);
    expect((await User.findById(fan.id).lean()).previousRank).toBe(1);
    expect((await User.findById(fan.id).lean()).totalPoints).toBe(40);
    const board = await leaderboardData(null, { matchId: "demo", matchNumber: 7 });
    const byId = Object.fromEntries(board.leaderboard.map((row) => [row.userId, row]));
    expect(byId[leader.id]).toMatchObject({ rank: 1, points: 50, movement: 1, captain: null });
    expect(byId[fan.id].rank).toBe(2);
    expect(byId[fan.id].movement).toBe(-1);
    expect(byId[fan.id].captain).toMatchObject({ player: "Yash Thakur", bonusPoints: 0 });
  });

  it("snapshots ranks before a positive award and reports exact displacement movement", async () => {
    const fanA = await makeUser("Move A", 40, 7);
    const fanB = await makeUser("Move B", 30, 7);
    const fanC = await makeUser("Move C", 20, 7);
    const fanD = await makeUser("Move D", 10, 7);
    await seedPick(fanB.id, 7, "Aarav Shah", "MUM");
    await seedPick(fanD.id, 7, "Kabir Singh", "DEL");
    for (const batRuns of [6, 6, 6, 6, 1]) {
      await seedBall({ matchNumber: 7, batRuns, runs: batRuns, batter: "Aarav Shah", bowler: "Kabir Singh" });
    }
    const result = await scoreCaptainBonuses("demo", 7);
    expect(result.awardedPoints).toBe(25);
    const board = await leaderboardData(null, { matchId: "demo", matchNumber: 7 });
    const byId = Object.fromEntries(board.leaderboard.map((row) => [row.userId, row]));
    expect(byId[fanB.id]).toMatchObject({ rank: 1, points: 55, movement: 1 });
    expect(byId[fanA.id]).toMatchObject({ rank: 2, points: 40, movement: -1, captain: null });
    expect(byId[fanC.id]).toMatchObject({ rank: 3, points: 20, movement: 0, captain: null });
    expect(byId[fanD.id]).toMatchObject({ rank: 4, points: 10, movement: 0 });
    expect(byId[fanD.id].captain).toMatchObject({ player: "Kabir Singh", bonusPoints: 0 });
    const previous = {};
    for (const fan of [fanA, fanB, fanC, fanD]) {
      previous[fan.id] = (await User.findById(fan.id).lean()).previousRank;
    }
    expect(previous[fanA.id]).toBe(1);
    expect(previous[fanB.id]).toBe(2);
    expect(previous[fanC.id]).toBe(3);
    expect(previous[fanD.id]).toBe(4);
  });

  it("never double-awards across repeated scoring and heal flush replays", async () => {
    const fan = await makeUser("Replay Fan", 5);
    await seedPick(fan.id, 7, "Aarav Shah", "MUM");
    await seedBall({ matchNumber: 7, batRuns: 12, runs: 12, batter: "Aarav Shah" });
    const first = await scoreCaptainBonuses("demo", 7);
    expect(first).toMatchObject({ scored: 1, awardedPoints: 12 });
    const scoredPick = await CaptainPick.findOne({ userId: fan.id }).lean();
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const replay = await scoreCaptainBonuses("demo", 7);
      expect(replay).toMatchObject({ scored: 0, awardedPoints: 0, awards: [] });
    }
    expect(await flushPendingCaptainBonuses({ _id: "demo", matchNumber: 8, status: "live" })).toBe(0);
    expect((await User.findById(fan.id).lean()).totalPoints).toBe(17);
    const after = await CaptainPick.findOne({ userId: fan.id }).lean();
    expect(after.bonusPoints).toBe(12);
    expect(new Date(after.scoredAt).getTime()).toBe(new Date(scoredPick.scoredAt).getTime());
    const board = await request(app).get("/api/matches/demo/leaderboard");
    const row = board.body.leaderboard.find((entry) => entry.userId === fan.id);
    expect(row.points).toBe(17);
  });

  it("awards exactly once under concurrent scoring calls", async () => {
    const fanA = await makeUser("Concurrent A", 0);
    const fanB = await makeUser("Concurrent B", 0);
    await seedPick(fanA.id, 7, "Aarav Shah", "MUM");
    await seedPick(fanB.id, 7, "Kabir Singh", "DEL");
    await seedBall({ matchNumber: 7, batRuns: 10, runs: 10, batter: "Aarav Shah", bowler: "Kabir Singh" });
    await seedBall({ matchNumber: 7, batRuns: 3, runs: 3, batter: "Kabir Singh", bowler: "Aarav Shah" });
    const results = await Promise.all([
      scoreCaptainBonuses("demo", 7),
      scoreCaptainBonuses("demo", 7),
      scoreCaptainBonuses("demo", 7)
    ]);
    expect(results.reduce((sum, result) => sum + result.scored, 0)).toBe(2);
    expect(results.reduce((sum, result) => sum + result.awardedPoints, 0)).toBe(13);
    expect((await User.findById(fanA.id).lean()).totalPoints).toBe(10);
    expect((await User.findById(fanB.id).lean()).totalPoints).toBe(3);
    expect(await CaptainPick.countDocuments({ status: "scored" })).toBe(2);
  });

  it("heals multiple earlier matchNumbers, leaves the current open pick, and scores a completed current match", async () => {
    const fan = await makeUser("Heal Fan", 0);
    await seedPick(fan.id, 5, "Aarav Shah", "MUM");
    await seedPick(fan.id, 6, "Kabir Singh", "DEL");
    await seedPick(fan.id, 7, "Rohan Verma", "MUM");
    await seedBall({ matchNumber: 5, batRuns: 5, runs: 5, batter: "Aarav Shah" });
    await seedBall({ matchNumber: 6, batRuns: 6, runs: 6, batter: "Kabir Singh" });
    await seedBall({ matchNumber: 7, batRuns: 7, runs: 7, batter: "Rohan Verma" });
    expect(await flushPendingCaptainBonuses(null)).toBe(0);
    expect(await flushPendingCaptainBonuses({ _id: "demo", matchNumber: 7, status: "live" })).toBe(2);
    expect((await User.findById(fan.id).lean()).totalPoints).toBe(11);
    const current = await CaptainPick.findOne({ userId: fan.id, matchNumber: 7 }).lean();
    expect(current.status).toBe("open");
    expect(await flushPendingCaptainBonuses({ _id: "demo", matchNumber: 7, status: "live" })).toBe(0);
    expect(await flushPendingCaptainBonuses({ _id: "demo", matchNumber: 7, status: "completed" })).toBe(1);
    expect((await User.findById(fan.id).lean()).totalPoints).toBe(18);
    expect(await flushPendingCaptainBonuses({ _id: "demo", matchNumber: 7, status: "completed" })).toBe(0);
    expect((await User.findById(fan.id).lean()).totalPoints).toBe(18);
  });

  it("heals an earlier unscored pick on a simulator tick before the next ball", async () => {
    const fan = await makeUser("Tick Heal Fan", 0);
    await seedPick(fan.id, 7, "Aarav Shah", "MUM");
    await seedBall({ matchNumber: 7, batRuns: 14, runs: 14, batter: "Aarav Shah" });
    await setMatch({ matchNumber: 8, status: "live", innings: 1, legalBalls: 0 });
    const ball = await simulateOneBallForMatch("demo", {
      batRuns: 1, extraType: "none", extraRuns: 0, wicket: false
    });
    expect(ball.matchNumber).toBe(8);
    const pick = await CaptainPick.findOne({ userId: fan.id, matchNumber: 7 }).lean();
    expect(pick.status).toBe("scored");
    expect(pick.bonusPoints).toBe(14);
    expect((await User.findById(fan.id).lean()).totalPoints).toBe(14);
  });

  it("keeps prediction scoring unchanged while a captain is open, then adds bonus separately", async () => {
    const fan = await makeUser("Prediction Fan", 0);
    await seedPick(fan.id, 7, "Aarav Shah", "MUM");
    await Prediction.create({
      userId: fan.id, matchId: "demo", matchNumber: 7, innings: 1, over: 1,
      bucket: "6-10", status: "open"
    });
    await seedBall({ matchNumber: 7, over: 1, batRuns: 4, runs: 4, batter: "Aarav Shah" });
    await seedBall({ matchNumber: 7, over: 1, batRuns: 4, runs: 4, batter: "Aarav Shah" });
    const over = await scoreOver("demo", 7, 1, 1);
    expect(over).toMatchObject({ runs: 8, bucket: "6-10", scored: 1 });
    expect((await User.findById(fan.id).lean()).totalPoints).toBe(10);
    const openPick = await CaptainPick.findOne({ userId: fan.id }).lean();
    expect(openPick.status).toBe("open");
    expect(openPick.bonusPoints).toBeNull();
    const bonus = await scoreCaptainBonuses("demo", 7);
    expect(bonus.awardedPoints).toBe(8);
    expect((await User.findById(fan.id).lean()).totalPoints).toBe(18);
    const replayOver = await scoreOver("demo", 7, 1, 1);
    expect(replayOver).toBeNull();
    expect((await User.findById(fan.id).lean()).totalPoints).toBe(18);
  });
});

describe("captain contract safety", () => {
  beforeEach(async () => {
    await resetAll();
    await setMatch();
  });

  it("keeps matchView exact keys with no captain fields leaking in", async () => {
    const fan = await makeUser("Contract Fan");
    await postCaptain(fan.token, { player: "Aarav Shah" });
    const res = await request(app).get("/api/matches/demo");
    expect(res.status).toBe(200);
    expect(sortedKeys(res.body.match)).toEqual([
      "battingTeam", "bowlingTeam", "currentSeq", "firstInningsScore", "id",
      "innings", "lastWicket", "matchNumber", "result", "score", "status",
      "striker", "nonStriker", "bowler", "teams", "thisOver", "updatedAt"
    ].sort());
    expect(sortedKeys(res.body.match.score)).toEqual([
      "ballsLeft", "crr", "legalBalls", "overs", "projected", "runs",
      "runsNeeded", "target", "wickets"
    ].sort());
    expect(JSON.stringify(res.body.match)).not.toContain("captain");
    const list = await request(app).get("/api/matches");
    expect(list.body.matches[0].paused).toBe(false);
    expect(list.body.matches[0].captain).toBeUndefined();
  });

  it("keeps the bare leaderboard shape exact and adds captain only with match context", async () => {
    const fanA = await makeUser("Bare A", 30);
    const fanB = await makeUser("Bare B", 20);
    await seedPick(fanA.id, 1, "Aarav Shah", "MUM");
    const bare = await leaderboardData(fanA.id);
    expect(sortedKeys(bare)).toEqual(["leaderboard", "me"]);
    for (const row of bare.leaderboard) {
      expect(sortedKeys(row)).toEqual(["movement", "name", "points", "rank", "userId"]);
    }
    expect(sortedKeys(bare.me)).toEqual(["movement", "points", "rank"]);
    const contextual = await leaderboardData(fanA.id, { matchId: "demo", matchNumber: 1 });
    const rowA = contextual.leaderboard.find((row) => row.userId === fanA.id);
    const rowB = contextual.leaderboard.find((row) => row.userId === fanB.id);
    expect(sortedKeys(rowA)).toEqual(["captain", "movement", "name", "points", "rank", "userId"]);
    expect(sortedKeys(rowA.captain)).toEqual([
      "bonusPoints", "captainRuns", "captainWickets", "player", "status", "teamCode"
    ]);
    expect(rowB.captain).toBeNull();
    expect(contextual.me.captain.player).toBe("Aarav Shah");
    const wrongNumber = await leaderboardData(fanA.id, { matchId: "demo", matchNumber: 99 });
    expect(wrongNumber.leaderboard.find((row) => row.userId === fanA.id).captain).toBeNull();
    const guestBoard = await request(app).get("/api/matches/demo/leaderboard");
    expect(guestBoard.body.me).toBeNull();
    expect(guestBoard.body.leaderboard[0].captain.player).toBe("Aarav Shah");
  });

  it("exposes the captain badge for a fan ranked outside the top 50", async () => {
    for (let index = 0; index < 55; index += 1) {
      await makeUser(`Ranked ${index}`, 1000 - index);
    }
    const me = await makeUser("Outside Fan", 1);
    await seedPick(me.id, 1, "Kabir Singh", "DEL");
    const data = await leaderboardData(me.id, { matchId: "demo", matchNumber: 1 });
    expect(data.leaderboard).toHaveLength(50);
    expect(data.me).toMatchObject({ rank: 56, points: 1 });
    expect(data.me.captain).toMatchObject({ player: "Kabir Singh", teamCode: "DEL" });
    const bare = await leaderboardData(me.id);
    expect(bare.me).toEqual({ rank: 56, points: 1, movement: 0 });
  });

  it("keeps predictions/me and captain GET shapes additive and exact", async () => {
    const fan = await makeUser("Shape Fan");
    const guest = await getCaptain(null);
    expect(sortedKeys(guest.body)).toEqual([
      "captain", "current", "dayKey", "lock", "locked", "matchId", "matchNumber", "squads"
    ]);
    expect(guest.body.lock).toEqual({ innings: 1, over: 5 });
    expect(guest.body.current).toEqual({ innings: 1, over: 1 });
    expect(sortedKeys(guest.body.squads[0])).toEqual(["code", "name", "players"]);
    const meBefore = await request(app)
      .get("/api/matches/demo/predictions/me")
      .set("Authorization", `Bearer ${fan.token}`);
    expect(meBefore.body.captain).toBeNull();
    expect(meBefore.body.captainLocked).toBe(false);
    expect(meBefore.body.me.captain).toBeNull();
    for (const key of ["predictions", "currentPrediction", "activePrediction", "lastResult", "target", "points", "rank", "me"]) {
      expect(meBefore.body).toHaveProperty(key);
    }
    const created = await postCaptain(fan.token, { player: "Aarav Shah" });
    expect(sortedKeys(created.body)).toEqual(["captain", "locked"]);
    expect(sortedKeys(created.body.captain)).toEqual([
      "bonusPoints", "captainRuns", "captainWickets", "createdAt", "dayKey", "id",
      "matchId", "matchNumber", "player", "scoredAt", "status", "teamCode",
      "updatedAt", "userId"
    ]);
    const meAfter = await request(app)
      .get("/api/matches/demo/predictions/me")
      .set("Authorization", `Bearer ${fan.token}`);
    expect(meAfter.body.captain.player).toBe("Aarav Shah");
    expect(meAfter.body.me.captain.player).toBe("Aarav Shah");
  });

  it("keeps fanout room isolation, captain_bonus repeat delivery and chat message id dedupe intact", () => {
    const hub = createHub({ bus: null, instanceId: "captain-adversarial" });
    const receivedDemo = [];
    const receivedOther = [];
    hub.addClient("demo", { send: (payload) => receivedDemo.push(JSON.parse(payload)) });
    hub.addClient("match-2", { send: (payload) => receivedOther.push(JSON.parse(payload)) });
    const bonus = {
      type: "captain_bonus",
      matchId: "demo",
      matchNumber: 7,
      awards: [{ userId: "u1", player: "Aarav Shah", teamCode: "MUM", captainRuns: 6, captainWickets: 1, bonusPoints: 26 }]
    };
    expect(hub.publishMessage("demo", bonus)).toBe(1);
    expect(hub.publishMessage("demo", bonus)).toBe(1);
    expect(receivedDemo).toEqual([bonus, bonus]);
    expect(receivedOther).toEqual([]);
    const chat = { type: "chat", message: { id: "msg-1", text: "hello" } };
    expect(hub.publishMessage("demo", chat)).toBe(1);
    expect(hub.publishMessage("demo", chat)).toBe(0);
    expect(receivedDemo.filter((entry) => entry.message?.id === "msg-1")).toHaveLength(1);
    expect(hub.publishMessage("demo", { type: "captain_bonus", matchId: "demo", matchNumber: 8, awards: [] })).toBe(1);
    hub.close();
  });
});

describe("captain bonus websocket broadcast", () => {
  beforeEach(async () => {
    await resetAll();
    await setMatch({ matchNumber: 41, innings: 2, legalBalls: 60 });
  });

  it("broadcasts captain_bonus then leaderboard on award, nothing on replay, and no leaderboard on zero bonus", async () => {
    const fan = await makeUser("Socket Fan", 0);
    await seedPick(fan.id, 41, "Aarav Shah", "MUM");
    await seedBall({ matchNumber: 41, batRuns: 6, runs: 6, batter: "Aarav Shah" });
    await seedBall({ matchNumber: 41, innings: 2, batRuns: 0, runs: 0, wicket: true, batter: "Kabir Singh", bowler: "Aarav Shah" });
    const { ws, messages } = connectWs("demo");
    await waitFor(() => messages.some((message) => message.type === "caught_up"));
    messages.length = 0;
    const result = await scoreCaptainBonuses("demo", 41);
    expect(result.awardedPoints).toBe(26);
    await waitFor(() => messages.some((message) => message.type === "leaderboard"));
    const bonusIndex = messages.findIndex((message) => message.type === "captain_bonus");
    const boardIndex = messages.findIndex((message) => message.type === "leaderboard");
    expect(bonusIndex).toBeGreaterThanOrEqual(0);
    expect(boardIndex).toBeGreaterThan(bonusIndex);
    expect(messages[bonusIndex]).toEqual({
      type: "captain_bonus",
      matchId: "demo",
      matchNumber: 41,
      awards: [{
        userId: fan.id,
        player: "Aarav Shah",
        teamCode: "MUM",
        captainRuns: 6,
        captainWickets: 1,
        bonusPoints: 26
      }]
    });
    expect(messages[boardIndex].matchId).toBe("demo");
    const row = messages[boardIndex].leaderboard.find((entry) => entry.userId === fan.id);
    expect(row.points).toBe(26);
    expect(row.captain).toMatchObject({ player: "Aarav Shah", status: "scored", bonusPoints: 26 });
    const delivered = messages.length;
    await scoreCaptainBonuses("demo", 41);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(messages).toHaveLength(delivered);
    messages.length = 0;
    await seedPick(fan.id, 42, "Yash Thakur", "MUM");
    const zero = await scoreCaptainBonuses("demo", 42);
    expect(zero).toMatchObject({ scored: 1, awardedPoints: 0 });
    await waitFor(() => messages.some((message) => message.type === "captain_bonus"));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(messages.filter((message) => message.type === "captain_bonus")).toHaveLength(1);
    expect(messages.some((message) => message.type === "leaderboard")).toBe(false);
    expect((await User.findById(fan.id).lean()).totalPoints).toBe(26);
    ws.terminate();
  });
});

describe("captain client rendering adversarial", () => {
  const squads = [
    {
      code: "MUM",
      name: "Mumbai Meteors",
      players: ["Aarav Shah", "Rohan Verma", "Ishaan Rao", "Dev Patel", "Nikhil Menon", "Samar Iqbal", "Varun Nair", "Aditya Kulkarni", "Rahul Bhosale", "Kunal Desai", "Yash Thakur"]
    },
    {
      code: "DEL",
      name: "Delhi Dynamos",
      players: ["Kabir Singh", "Arjun Malhotra", "Reyansh Gupta", "Vihaan Sharma", "Ayaan Khan", "Dhruv Chauhan", "Shaurya Rana", "Lakshya Yadav", "Pranav Joshi", "Rudra Pratap", "Veer Saxena"]
    }
  ];
  const match = { matchNumber: 1, innings: 1, status: "live", score: { legalBalls: 0 } };
  const user = { id: "fan-1", name: "Fan", totalPoints: 0 };

  function renderCard(overrides = {}) {
    return renderToStaticMarkup(React.createElement(PredictCard, {
      match,
      user,
      leaderboard: [],
      myPrediction: null,
      onPredict: () => {},
      captainState: { captain: null, squads, locked: false, loading: false, error: "" },
      onPickCaptain: () => {},
      ...overrides
    }));
  }

  it("renders all 22 players from both squads with exactly one pressed selected captain", () => {
    const html = renderCard({
      captainState: {
        captain: { player: "Kabir Singh", teamCode: "DEL", status: "open" },
        squads,
        locked: false,
        loading: false,
        error: ""
      }
    });
    for (const squad of squads) {
      expect(html).toContain(squad.name);
      for (const player of squad.players) expect(html).toContain(player);
    }
    expect(html.match(/captain-player-btn/g)).toHaveLength(22);
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(html).toContain("captain-player-btn selected");
    expect(html).toContain("captain-badge");
    expect(html).toContain("Captain: <strong>Kabir Singh</strong>");
    expect(html).toContain("runs scored");
    expect(html).toContain("20 for every wicket");
  });

  it("renders guest, loading, error and empty-squad states honestly", () => {
    const guest = renderCard({ user: null });
    expect(guest).toContain("Sign in to pick your captain for this match.");
    expect(guest).toContain("Aarav Shah");
    const guestCaptainButtons = guest.match(/<button[^>]*captain-player-btn[^>]*>/g) || [];
    expect(guestCaptainButtons).toHaveLength(22);
    expect(guestCaptainButtons.every((button) => !button.includes("disabled"))).toBe(true);
    const loading = renderCard({
      captainState: { captain: null, squads: [], locked: false, loading: true, error: "" }
    });
    expect(loading).toContain("Loading squads...");
    expect(loading).toContain("aria-busy=\"true\"");
    expect(loading).not.toContain("captain-player-btn");
    const error = renderCard({
      captainState: { captain: null, squads, locked: false, loading: false, error: "Captain picks could not be loaded." },
      onRetryCaptain: () => {}
    });
    expect(error).toContain("role=\"alert\"");
    expect(error).toContain("Captain picks could not be loaded.");
    expect(error).toContain("captain-retry-btn");
    expect(error).toContain("Retry");
    const empty = renderCard({
      captainState: { captain: null, squads: [], locked: false, loading: false, error: "" }
    });
    expect(empty).toContain("Squads are not available yet.");
  });

  it("renders locked with and without a captain, scored bonus, busy and message states", () => {
    const lockedMatch = { ...match, score: { legalBalls: 24 } };
    const lockedWith = renderCard({
      match: lockedMatch,
      captainState: {
        captain: { player: "Aarav Shah", teamCode: "MUM", status: "open" },
        squads,
        locked: true,
        loading: false,
        error: ""
      }
    });
    expect(lockedWith).toContain("Captain locked: Aarav Shah.");
    const lockedButtons = lockedWith.match(/<button[^>]*captain-player-btn[^>]*>/g) || [];
    expect(lockedButtons).toHaveLength(22);
    expect(lockedButtons.every((button) => button.includes("disabled"))).toBe(true);
    const lockedWithout = renderCard({
      match: { ...match, innings: 2, score: { legalBalls: 0 } },
      captainState: { captain: null, squads, locked: false, loading: false, error: "" }
    });
    expect(lockedWithout).toContain("Captain picks are locked for this match");
    const scored = renderCard({
      captainState: {
        captain: {
          player: "Aarav Shah", teamCode: "MUM", status: "scored",
          captainRuns: 32, captainWickets: 1, bonusPoints: 52
        },
        squads,
        locked: true,
        loading: false,
        error: ""
      }
    });
    expect(scored).toContain("Captain bonus:");
    expect(scored).toContain("+52 pts");
    expect(scored).toContain("(32 runs, 1 wickets)");
    expect(scored).toContain("+52");
    const busy = renderCard({ captainBusy: true, captainMessage: "Captain set: Aarav Shah." });
    expect(busy).toContain("Saving your captain...");
    expect(busy).toContain("Captain set: Aarav Shah.");
    const busyButtons = busy.match(/<button[^>]*captain-player-btn[^>]*>/g) || [];
    expect(busyButtons.every((button) => button.includes("disabled"))).toBe(true);
  });

  it("renders leaderboard badges on rows and the pinned rank, and none without a captain", () => {
    const captain = {
      player: "Kabir Singh", teamCode: "DEL", status: "scored",
      captainRuns: 11, captainWickets: 1, bonusPoints: 31
    };
    const html = renderToStaticMarkup(React.createElement(Leaderboard, {
      leaderboard: [
        { rank: 1, userId: "fan-1", name: "Fan One", points: 31, movement: 1, captain },
        { rank: 2, userId: "fan-2", name: "Fan Two", points: 20, movement: -1, captain: null }
      ],
      user: { id: "fan-1", name: "Fan One", totalPoints: 31 },
      me: { rank: 1, points: 31, movement: 1, captain }
    }));
    expect(html.match(/captain-badge/g).length).toBeGreaterThanOrEqual(2);
    expect(html).toContain("Kabir Singh");
    expect(html).toContain("+31");
    expect(html).toContain("Your rank 1");
    const bare = renderToStaticMarkup(React.createElement(Leaderboard, {
      leaderboard: [{ rank: 1, userId: "fan-2", name: "Fan Two", points: 20, movement: 0 }],
      user: null,
      me: null
    }));
    expect(bare).not.toContain("captain-badge");
    expect(bare).toContain("Fan Two");
  });

  it("keeps 48px captain targets, Barlow badge numerals and the guest login-sheet tap path", () => {
    const styles = readFileSync(new URL("../client/src/styles.css", import.meta.url), "utf8");
    expect(styles).toMatch(/\.captain-player-btn \{[^}]*min-height: 48px/);
    expect(styles).toMatch(/\.captain-player-btn \{[^}]*min-width: 48px/);
    expect(styles).toMatch(/\.captain-retry-btn \{[^}]*min-height: 48px/);
    expect(styles).toMatch(/\.captain-badge-mark \{[^}]*font-family: "Barlow Condensed"/);
    expect(styles).toMatch(/\.captain-badge-bonus \{[^}]*font-family: "Barlow Condensed"/);
    expect(styles).toMatch(/\.captain-squad-code \{[^}]*font-family: "Barlow Condensed"/);
    const appSource = readFileSync(new URL("../client/src/App.jsx", import.meta.url), "utf8");
    const handler = appSource.slice(appSource.indexOf("async function handlePickCaptain"));
    expect(handler.indexOf("setLoginOpen(true)")).toBeGreaterThanOrEqual(0);
    expect(handler.indexOf("setLoginOpen(true)")).toBeLessThan(handler.indexOf("fetch("));
    expect(appSource).toContain("message.type === \"captain_bonus\"");
  });
});
