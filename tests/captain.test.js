import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createApp } from "../server/src/app.js";
import { connectDb, disconnectDb } from "../server/src/db.js";
import { seedUsers } from "../server/src/seed.js";
import { ensureDemoMatch, simulateOneBallForMatch } from "../server/src/engine/simulator.js";
import { Ball, CaptainPick, ChatMessage, Counter, Match, Prediction, User } from "../server/src/models.js";
import {
  captainBonusForBalls,
  captainLockState,
  flushPendingCaptainBonuses,
  istDayKey,
  scoreCaptainBonuses
} from "../server/src/services/captain.js";
import PredictCard from "../client/src/components/PredictCard.jsx";
import Leaderboard from "../client/src/components/Leaderboard.jsx";

globalThis.React = React;

const app = createApp();
let fan;

async function signup(name, email) {
  const res = await request(app).post("/api/auth/signup").send({ name, email, password: "password123" });
  expect(res.status).toBe(201);
  return { token: res.body.token, user: res.body.user };
}

function pick(token, player, matchId = "demo") {
  return request(app)
    .post(`/api/matches/${matchId}/captain`)
    .set("Authorization", `Bearer ${token}`)
    .send({ player });
}

beforeAll(async () => {
  await connectDb(process.env.TEST_MONGODB_URI || "");
  await Promise.all([
    User.deleteMany({}),
    Match.deleteMany({}),
    Ball.deleteMany({}),
    Counter.deleteMany({}),
    Prediction.deleteMany({}),
    CaptainPick.deleteMany({}),
    ChatMessage.deleteMany({})
  ]);
  await seedUsers();
  await ensureDemoMatch();
  fan = await signup("Captain Fan", "captain@example.com");
}, 180000);

afterAll(async () => {
  await disconnectDb();
}, 60000);

describe("captain day boundary and lock rule", () => {
  it("uses the IST calendar day", () => {
    expect(istDayKey(new Date("2026-12-22T18:29:00.000Z"))).toBe("2026-12-22");
    expect(istDayKey(new Date("2026-12-22T18:30:00.000Z"))).toBe("2026-12-23");
    expect(istDayKey(new Date("2026-12-22T19:00:00.000Z"))).toBe("2026-12-23");
  });

  it("allows changes while innings 1 over is below 5 and locks once over 5 starts", () => {
    const at = (innings, legalBalls, status = "live") => ({
      status,
      innings: { number: innings, legalBalls }
    });
    expect(captainLockState(at(1, 0)).locked).toBe(false);
    expect(captainLockState(at(1, 23)).locked).toBe(false);
    expect(captainLockState(at(1, 24)).locked).toBe(true);
    expect(captainLockState(at(1, 30)).locked).toBe(true);
    expect(captainLockState(at(2, 0)).locked).toBe(true);
    expect(captainLockState(at(1, 0, "innings_break")).locked).toBe(false);
    expect(captainLockState(at(2, 0, "innings_break")).locked).toBe(true);
    expect(captainLockState(at(1, 0, "completed")).locked).toBe(true);
  });
});

describe("captain pick API", () => {
  it("rejects unauthenticated picks and unknown matches", async () => {
    const unauth = await request(app)
      .post("/api/matches/demo/captain")
      .send({ player: "Aarav Shah" });
    expect(unauth.status).toBe(401);

    const unknownPost = await pick(fan.token, "Aarav Shah", "nope");
    expect(unknownPost.status).toBe(404);
    expect(unknownPost.body.error.code).toBe("MATCH_NOT_FOUND");

    const unknownGet = await request(app).get("/api/matches/nope/captain");
    expect(unknownGet.status).toBe(404);
    expect(unknownGet.body.error.code).toBe("MATCH_NOT_FOUND");
  });

  it("serves squads to guests with no captain", async () => {
    const res = await request(app).get("/api/matches/demo/captain");
    expect(res.status).toBe(200);
    expect(res.body.captain).toBeNull();
    expect(res.body.locked).toBe(false);
    expect(res.body.lock).toEqual({ innings: 1, over: 5 });
    expect(res.body.squads).toHaveLength(2);
    expect(res.body.squads[0].players).toHaveLength(11);
    expect(res.body.squads[1].players).toHaveLength(11);
    expect(res.body.dayKey).toBe(istDayKey());
  });

  it("rejects players outside the match squads and missing players", async () => {
    const outside = await pick(fan.token, "Aarush Bhatt");
    expect(outside.status).toBe(422);
    const missing = await request(app)
      .post("/api/matches/demo/captain")
      .set("Authorization", `Bearer ${fan.token}`)
      .send({});
    expect(missing.status).toBe(422);
  });

  it("creates one pick, allows changing it, and exposes it additively", async () => {
    const created = await pick(fan.token, "Aarav Shah");
    expect(created.status).toBe(201);
    expect(created.body.captain.player).toBe("Aarav Shah");
    expect(created.body.captain.teamCode).toBe("MUM");
    expect(created.body.captain.status).toBe("open");
    expect(created.body.captain.dayKey).toBe(istDayKey());

    const changed = await pick(fan.token, "kabir singh");
    expect(changed.status).toBe(200);
    expect(changed.body.captain.player).toBe("Kabir Singh");
    expect(changed.body.captain.teamCode).toBe("DEL");
    expect(changed.body.captain.id).toBe(created.body.captain.id);
    expect(await CaptainPick.countDocuments({ userId: fan.user.id, matchId: "demo" })).toBe(1);

    const state = await request(app)
      .get("/api/matches/demo/captain")
      .set("Authorization", `Bearer ${fan.token}`);
    expect(state.status).toBe(200);
    expect(state.body.captain.player).toBe("Kabir Singh");

    const me = await request(app)
      .get("/api/matches/demo/predictions/me")
      .set("Authorization", `Bearer ${fan.token}`);
    expect(me.status).toBe(200);
    expect(me.body.captain.player).toBe("Kabir Singh");
    expect(me.body.captainLocked).toBe(false);
    expect(me.body.me.captain.player).toBe("Kabir Singh");

    const board = await request(app)
      .get("/api/matches/demo/leaderboard")
      .set("Authorization", `Bearer ${fan.token}`);
    expect(board.status).toBe(200);
    const row = board.body.leaderboard.find((entry) => entry.userId === fan.user.id);
    expect(row.captain.player).toBe("Kabir Singh");
    expect(board.body.me.captain.player).toBe("Kabir Singh");
  });

  it("locks at over 5 of innings 1 and stays locked in innings 2", async () => {
    await Match.updateOne({ _id: "demo" }, { $set: { "innings.legalBalls": 23 } });
    const stillOpen = await pick(fan.token, "Aarav Shah");
    expect(stillOpen.status).toBe(200);

    await Match.updateOne({ _id: "demo" }, { $set: { "innings.legalBalls": 24 } });
    const locked = await pick(fan.token, "Kabir Singh");
    expect(locked.status).toBe(423);
    expect(locked.body.error.code).toBe("CAPTAIN_LOCKED");
    expect(locked.body.locked).toBe(true);
    expect(locked.body.captain.player).toBe("Aarav Shah");

    const state = await request(app)
      .get("/api/matches/demo/captain")
      .set("Authorization", `Bearer ${fan.token}`);
    expect(state.body.locked).toBe(true);
    expect(state.body.current).toEqual({ innings: 1, over: 5 });

    await Match.updateOne(
      { _id: "demo" },
      { $set: { "innings.number": 2, "innings.legalBalls": 0 } }
    );
    const secondInnings = await pick(fan.token, "Kabir Singh");
    expect(secondInnings.status).toBe(423);
    expect(await CaptainPick.countDocuments({ userId: fan.user.id, matchId: "demo" })).toBe(1);
  });
});

describe("captain client rendering", () => {
  const squads = [
    { code: "MUM", name: "Mumbai Meteors", players: ["Aarav Shah", "Rohan Verma"] },
    { code: "DEL", name: "Delhi Dynamos", players: ["Kabir Singh", "Arjun Malhotra"] }
  ];
  const match = {
    matchNumber: 1,
    innings: 1,
    status: "live",
    score: { legalBalls: 0 }
  };

  it("renders the picker for both squads with the captain badge", () => {
    const html = renderToStaticMarkup(
      React.createElement(PredictCard, {
        match,
        user: { id: "fan-1", name: "Fan", totalPoints: 0 },
        leaderboard: [],
        myPrediction: null,
        onPredict: () => {},
        captainState: {
          captain: { player: "Aarav Shah", teamCode: "MUM", status: "open" },
          squads,
          locked: false,
          loading: false,
          error: ""
        },
        onPickCaptain: () => {}
      })
    );
    expect(html).toContain("Your captain");
    expect(html).toContain("Mumbai Meteors");
    expect(html).toContain("Delhi Dynamos");
    expect(html).toContain("Kabir Singh");
    expect(html).toContain("captain-badge");
    expect(html).toContain("aria-pressed=\"true\"");
    expect(html).toContain("until over 5 of");
  });

  it("renders the locked state honestly and the leaderboard badge", () => {
    const lockedMatch = { ...match, score: { legalBalls: 24 } };
    const html = renderToStaticMarkup(
      React.createElement(PredictCard, {
        match: lockedMatch,
        user: null,
        leaderboard: [],
        myPrediction: null,
        onPredict: () => {},
        captainState: { captain: null, squads, locked: true, loading: false, error: "" },
        onPickCaptain: () => {}
      })
    );
    expect(html).toContain("Captain picks are locked for this match");
    expect(html).toContain("disabled");

    const board = renderToStaticMarkup(
      React.createElement(Leaderboard, {
        leaderboard: [{
          rank: 1,
          userId: "fan-1",
          name: "Fan",
          points: 42,
          movement: 2,
          captain: {
            player: "Aarav Shah",
            teamCode: "MUM",
            status: "scored",
            captainRuns: 32,
            captainWickets: 1,
            bonusPoints: 52
          }
        }],
        user: { id: "fan-1", name: "Fan", totalPoints: 42 },
        me: { rank: 1, points: 42, movement: 2, captain: { player: "Aarav Shah", teamCode: "MUM", status: "scored", bonusPoints: 52 } }
      })
    );
    expect(board).toContain("captain-badge");
    expect(board).toContain("Aarav Shah");
    expect(board).toContain("+52");
  });
});

describe("captain bonus scoring", () => {
  it("computes runs plus 20 per wicket from ball facts only", () => {
    const balls = [
      { batter: "Aarav Shah", bowler: "Kabir Singh", batRuns: 4, wicket: false },
      { batter: "Aarav Shah", bowler: "Kabir Singh", batRuns: 6, wicket: false },
      { batter: "Aarav Shah", bowler: "Kabir Singh", batRuns: 0, wicket: false, extraType: "wide", extraRuns: 1 },
      { batter: "Kabir Singh", bowler: "Aarav Shah", batRuns: 0, wicket: true },
      { batter: "Arjun Malhotra", bowler: "Aarav Shah", batRuns: 0, wicket: true },
      { batter: "Rohan Verma", bowler: "Kabir Singh", batRuns: 3, wicket: false }
    ];
    expect(captainBonusForBalls(balls, "Aarav Shah")).toEqual({
      captainRuns: 10,
      captainWickets: 2,
      bonusPoints: 50
    });
    expect(captainBonusForBalls(balls, "Rohan Verma")).toEqual({
      captainRuns: 3,
      captainWickets: 0,
      bonusPoints: 3
    });
    expect(captainBonusForBalls([], "Aarav Shah").bonusPoints).toBe(0);
  });

  it("awards bonus once at match end, moves the leaderboard, and never double-awards", async () => {
    const bonusA = await signup("Bonus A", "bonus-a@example.com");
    const bonusB = await signup("Bonus B", "bonus-b@example.com");
    const noCaptain = await signup("No Captain", "no-captain@example.com");
    await User.updateOne({ _id: bonusA.user.id }, { $set: { totalPoints: 0 } });
    await User.updateOne({ _id: bonusB.user.id }, { $set: { totalPoints: 40 } });
    await User.updateOne({ _id: noCaptain.user.id }, { $set: { totalPoints: 30 } });
    await CaptainPick.create([
      {
        userId: bonusA.user.id, matchId: "demo", matchNumber: 7, dayKey: istDayKey(),
        player: "Aarav Shah", teamCode: "MUM", status: "open"
      },
      {
        userId: bonusB.user.id, matchId: "demo", matchNumber: 7, dayKey: istDayKey(),
        player: "Kabir Singh", teamCode: "DEL", status: "open"
      }
    ]);
    const seededPrediction = await Prediction.create({
      userId: bonusA.user.id, matchId: "demo", matchNumber: 7, innings: 1, over: 1,
      bucket: "0-5", runsScored: 4, points: 10, status: "scored"
    });
    const ballBase = {
      matchId: "demo", matchNumber: 7, innings: 1, over: 1, legal: true,
      extraType: "none", extraRuns: 0, commentary: "seeded",
      scoreAfter: { runs: 0, wickets: 0, legalBalls: 1 }
    };
    await Ball.create([
      { ...ballBase, seq: 700001, ballInOver: 1, runs: 4, batRuns: 4, wicket: false, batter: "Aarav Shah", bowler: "Kabir Singh" },
      { ...ballBase, seq: 700002, ballInOver: 2, runs: 6, batRuns: 6, wicket: false, batter: "Aarav Shah", bowler: "Kabir Singh" },
      { ...ballBase, seq: 700003, ballInOver: 3, runs: 1, batRuns: 1, wicket: false, batter: "Aarav Shah", bowler: "Arjun Malhotra" },
      { ...ballBase, seq: 700004, ballInOver: 4, runs: 2, batRuns: 2, wicket: false, batter: "Kabir Singh", bowler: "Rohan Verma" },
      { ...ballBase, seq: 700005, ballInOver: 5, runs: 0, batRuns: 0, wicket: true, batter: "Kabir Singh", bowler: "Aarav Shah" },
      { ...ballBase, seq: 700006, ballInOver: 6, runs: 0, batRuns: 0, wicket: true, batter: "Arjun Malhotra", bowler: "Aarav Shah" }
    ]);

    const result = await scoreCaptainBonuses("demo", 7);
    expect(result.scored).toBe(2);
    expect(result.awardedPoints).toBe(53);
    const awardA = result.awards.find((award) => award.userId === bonusA.user.id);
    expect(awardA).toMatchObject({ captainRuns: 11, captainWickets: 2, bonusPoints: 51 });
    const awardB = result.awards.find((award) => award.userId === bonusB.user.id);
    expect(awardB).toMatchObject({ captainRuns: 2, captainWickets: 0, bonusPoints: 2 });

    const board = await request(app).get("/api/matches/demo/leaderboard");
    expect(board.status).toBe(200);
    const byId = Object.fromEntries(board.body.leaderboard.map((row) => [row.userId, row]));
    expect(byId[bonusA.user.id].points).toBe(51);
    expect(byId[bonusA.user.id].rank).toBe(1);
    expect(byId[bonusA.user.id].movement).toBeGreaterThan(0);
    expect(byId[bonusB.user.id].points).toBe(42);
    expect(byId[bonusB.user.id].rank).toBe(2);
    expect(byId[bonusB.user.id].movement).toBe(-1);
    expect(byId[noCaptain.user.id].points).toBe(30);

    const replay = await scoreCaptainBonuses("demo", 7);
    expect(replay.scored).toBe(0);
    expect(replay.awardedPoints).toBe(0);
    const userA = await User.findById(bonusA.user.id).lean();
    expect(userA.totalPoints).toBe(51);
    const untouched = await Prediction.findById(seededPrediction._id).lean();
    expect(untouched.points).toBe(10);
    expect(untouched.status).toBe("scored");
  });

  it("heals an unscored pick from an earlier matchNumber exactly once", async () => {
    const healFan = await signup("Heal Fan", "heal@example.com");
    await CaptainPick.create({
      userId: healFan.user.id, matchId: "demo", matchNumber: 6, dayKey: istDayKey(),
      player: "Rohan Verma", teamCode: "MUM", status: "open"
    });
    await Ball.create({
      matchId: "demo", matchNumber: 6, seq: 600001, innings: 1, over: 1, ballInOver: 1,
      legal: true, runs: 3, batRuns: 3, extraType: "none", extraRuns: 0, wicket: false,
      batter: "Rohan Verma", bowler: "Kabir Singh", commentary: "seeded",
      scoreAfter: { runs: 3, wickets: 0, legalBalls: 1 }
    });
    const currentMatch = { _id: "demo", matchNumber: 7, status: "live" };
    expect(await flushPendingCaptainBonuses(currentMatch)).toBe(2);
    expect(await flushPendingCaptainBonuses(currentMatch)).toBe(0);
    const healed = await User.findById(healFan.user.id).lean();
    expect(healed.totalPoints).toBe(3);
  });

  it("awards the bonus through the simulator when the match ends", async () => {
    const endFan = await signup("End Fan", "end-fan@example.com");
    await Match.updateOne(
      { _id: "demo" },
      {
        $set: {
          matchNumber: 9,
          status: "live",
          breakTicksLeft: 0,
          result: null,
          firstInningsScore: "MUM 1/0 (0.1 ov)",
          firstInnings: {
            teamCode: "MUM", teamName: "Mumbai Meteors", runs: 1, wickets: 0,
            legalBalls: 1, overs: "0.1"
          },
          pendingResult: null,
          pendingSummaries: [],
          innings: {
            number: 2, battingTeamIndex: 1, runs: 1, wickets: 0, legalBalls: 0,
            strikerIndex: 0, nonStrikerIndex: 1, nextBatterIndex: 2, bowlerIndex: 10,
            thisOver: [], target: 2, lastWicket: null
          }
        }
      }
    );
    await CaptainPick.create({
      userId: endFan.user.id, matchId: "demo", matchNumber: 9, dayKey: istDayKey(),
      player: "Kabir Singh", teamCode: "DEL", status: "open"
    });
    await Ball.create([
      {
        matchId: "demo", matchNumber: 9, seq: 900001, innings: 2, over: 1, ballInOver: 1,
        legal: true, runs: 10, batRuns: 10, extraType: "none", extraRuns: 0, wicket: false,
        batter: "Kabir Singh", bowler: "Yash Thakur", commentary: "seeded",
        scoreAfter: { runs: 1, wickets: 0, legalBalls: 1 }
      },
      {
        matchId: "demo", matchNumber: 9, seq: 900002, innings: 1, over: 1, ballInOver: 1,
        legal: true, runs: 0, batRuns: 0, extraType: "none", extraRuns: 0, wicket: true,
        batter: "Aarav Shah", bowler: "Kabir Singh", commentary: "seeded",
        scoreAfter: { runs: 1, wickets: 1, legalBalls: 1 }
      }
    ]);
    await simulateOneBallForMatch("demo", {
      batRuns: 1, extraType: "none", extraRuns: 0, wicket: false
    });
    const pick = await CaptainPick.findOne({
      userId: endFan.user.id, matchId: "demo", matchNumber: 9
    }).lean();
    expect(pick.status).toBe("scored");
    expect(pick.captainRuns).toBe(11);
    expect(pick.captainWickets).toBe(1);
    expect(pick.bonusPoints).toBe(31);
    const user = await User.findById(endFan.user.id).lean();
    expect(user.totalPoints).toBe(31);
    const match = await Match.findById("demo").lean();
    expect(match.matchNumber).toBe(10);
  });
});
