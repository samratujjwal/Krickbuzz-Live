import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createApp } from "../server/src/app.js";
import { connectDb, disconnectDb } from "../server/src/db.js";
import { Ball, Match } from "../server/src/models.js";
import { aggregateMatchStats } from "../server/src/services/match-stats.js";
import { TEAM_POOL } from "../server/src/engine/teams.js";
import {
  ScorecardCard,
  extrasLine,
  fallOfWicketsLine,
  formatRate
} from "../client/src/components/ScorecardView.jsx";

globalThis.React = React;

const app = createApp();
const TEAMS = [TEAM_POOL[0], TEAM_POOL[1]];
const MUM = TEAM_POOL[0].players;
const DEL = TEAM_POOL[1].players;

function ball(seq, innings, over, batter, bowler, batRuns, opts = {}) {
  const extraType = opts.extraType || "none";
  const extraRuns = opts.extraRuns || 0;
  return {
    matchId: opts.matchId || "demo",
    seq,
    matchNumber: opts.matchNumber ?? 1,
    innings,
    over,
    ballInOver: opts.ballInOver || 1,
    legal: extraType === "none",
    runs: batRuns + extraRuns,
    batRuns,
    extraType,
    extraRuns,
    wicket: Boolean(opts.wicket),
    batter,
    bowler,
    commentary: "Seeded ball."
  };
}

function aggregate(balls, overrides = {}) {
  return aggregateMatchStats({
    matchId: "demo",
    matchNumber: 1,
    status: "live",
    currentInnings: 1,
    teams: TEAMS,
    firstInningsBattingIndex: 0,
    target: null,
    balls,
    ...overrides
  });
}

function renderCard(stats, selectedInnings = 1, overrides = {}) {
  return renderToStaticMarkup(
    React.createElement(ScorecardCard, {
      stats,
      selectedInnings,
      onSelectInnings: () => {},
      loading: false,
      error: "",
      onRetry: () => {},
      ...overrides
    })
  );
}

describe("adversarial: all-out innings", () => {
  it("all out with every batter having faced: 11 rows, 10 dismissed, no did-not-bat", () => {
    const balls = [];
    let seq = 0;
    for (const name of [MUM[0], MUM[2], MUM[3], MUM[4], MUM[5], MUM[6], MUM[7], MUM[8], MUM[9]]) {
      seq += 1;
      balls.push(ball(seq, 1, 1, name, "Veer Saxena", 0, { wicket: true }));
    }
    balls.push(ball(10, 1, 2, MUM[10], "Veer Saxena", 2));
    balls.push(ball(11, 1, 2, MUM[10], "Veer Saxena", 1));
    balls.push(ball(12, 1, 2, MUM[1], "Veer Saxena", 0, { wicket: true }));
    const first = aggregate(balls).innings[0];
    expect(first.total).toMatchObject({ runs: 3, wickets: 10, legalBalls: 12, overs: "2.0" });
    expect(first.batting).toHaveLength(11);
    expect(first.batting.filter((row) => !row.notOut)).toHaveLength(10);
    expect(first.batting.filter((row) => row.notOut).map((row) => row.name)).toEqual([MUM[10]]);
    expect(first.didNotBat).toEqual([]);
    expect(first.partnerships).toHaveLength(10);
    expect(first.partnerships.reduce((sum, row) => sum + row.runs, 0)).toBe(3);
    expect(first.fallOfWickets).toHaveLength(10);
    expect(first.fallOfWickets[9]).toEqual({
      wicket: 10, score: 3, batter: MUM[1], over: "2.0"
    });
    expect(first.bowling[0]).toMatchObject({ wickets: 10, overs: "2.0", runs: 3 });
  });

  it("all out where the last man never faces a ball: he is not out 0, not did-not-bat", () => {
    const balls = [];
    let seq = 0;
    for (const name of [MUM[0], MUM[2], MUM[3], MUM[4], MUM[5], MUM[6], MUM[7], MUM[8], MUM[9]]) {
      seq += 1;
      balls.push(ball(seq, 1, 1, name, "Veer Saxena", 0, { wicket: true }));
    }
    balls.push(ball(10, 1, 2, MUM[1], "Veer Saxena", 0, { wicket: true }));
    const first = aggregate(balls).innings[0];
    expect(first.total.wickets).toBe(10);
    expect(first.batting).toHaveLength(11);
    expect(first.didNotBat).toEqual([]);
    const lastMan = first.batting.find((row) => row.name === MUM[10]);
    expect(lastMan).toMatchObject({
      runs: 0, balls: 0, strikeRate: null, dismissal: "not out", notOut: true
    });
    expect(first.partnerships).toHaveLength(10);
    expect(first.partnerships[9].batters).toHaveLength(2);
    expect(new Set(first.partnerships[9].batters)).toEqual(new Set([MUM[1], MUM[10]]));
  });

  it("keeps a never-faced opener at order 2 while wickets fall at the other end", () => {
    const balls = [
      ball(1, 1, 1, MUM[0], "Veer Saxena", 0, { wicket: true }),
      ball(2, 1, 1, MUM[2], "Veer Saxena", 0, { wicket: true }),
      ball(3, 1, 1, MUM[3], "Veer Saxena", 2)
    ];
    const first = aggregate(balls).innings[0];
    expect(first.batting.map((row) => row.name)).toEqual([MUM[0], MUM[1], MUM[2], MUM[3]]);
    expect(first.batting[1]).toMatchObject({
      order: 2, runs: 0, balls: 0, strikeRate: null, notOut: true
    });
    expect(first.didNotBat).toEqual(MUM.slice(4));
  });
});

describe("adversarial: extras and maidens", () => {
  it("extras-only over: no legal ball, no run rate, no economy, wide is not a ball faced", () => {
    const balls = [
      ball(1, 1, 1, MUM[0], "Veer Saxena", 0, { extraType: "wide", extraRuns: 1 }),
      ball(2, 1, 1, MUM[0], "Veer Saxena", 0, { extraType: "wide", extraRuns: 1 }),
      ball(3, 1, 1, MUM[0], "Veer Saxena", 0, { extraType: "noball", extraRuns: 1 }),
      ball(4, 1, 1, MUM[0], "Veer Saxena", 4, { extraType: "noball", extraRuns: 1 }),
      ball(5, 1, 1, MUM[0], "Veer Saxena", 0, { extraType: "wide", extraRuns: 1 })
    ];
    const first = aggregate(balls).innings[0];
    expect(first.total).toEqual({
      runs: 9, wickets: 0, legalBalls: 0, overs: "0.0", runRate: null
    });
    expect(first.extras).toEqual({
      total: 5, wides: 3, wideCount: 3, noBalls: 2, noBallCount: 2, byes: 0, legByes: 0
    });
    expect(first.batting[0]).toMatchObject({
      name: MUM[0], runs: 4, balls: 2, fours: 1, strikeRate: 200, notOut: true
    });
    expect(first.batting[1]).toMatchObject({ name: MUM[1], balls: 0, strikeRate: null });
    expect(first.bowling).toEqual([{
      name: "Veer Saxena", overs: "0.0", legalBalls: 0, maidens: 0,
      runs: 9, wickets: 0, economy: null
    }]);
    expect(first.manhattan).toEqual([{ over: 1, runs: 9, wickets: 0 }]);
    expect(first.worm).toEqual([
      { over: 0, runs: 0, wickets: 0 },
      { over: 1, runs: 9, wickets: 0 }
    ]);
    expect(first.partnerships).toEqual([
      { wicket: 1, batters: [MUM[0], MUM[1]], runs: 9, balls: 2 }
    ]);
  });

  it("a wide or no-ball ruins a maiden, a shared or incomplete scoreless over is not one", () => {
    const balls = [];
    let seq = 0;
    const push = (over, bowler, opts = {}) => {
      seq += 1;
      balls.push(ball(seq, 1, over, MUM[0], bowler, 0, opts));
    };
    for (let i = 0; i < 5; i += 1) push(1, "Veer Saxena");
    push(1, "Veer Saxena", { extraType: "wide", extraRuns: 1 });
    push(1, "Veer Saxena");
    push(2, "Rudra Pratap", { extraType: "noball", extraRuns: 1 });
    for (let i = 0; i < 6; i += 1) push(2, "Rudra Pratap");
    for (let i = 0; i < 6; i += 1) push(3, "Veer Saxena");
    for (let i = 0; i < 3; i += 1) push(4, "Pranav Joshi");
    for (let i = 0; i < 3; i += 1) push(4, "Lakshya Yadav");
    for (let i = 0; i < 5; i += 1) push(5, "Pranav Joshi");
    const first = aggregate(balls).innings[0];
    const byName = Object.fromEntries(first.bowling.map((row) => [row.name, row]));
    expect(byName["Veer Saxena"]).toMatchObject({ overs: "2.0", maidens: 1, runs: 1 });
    expect(byName["Rudra Pratap"]).toMatchObject({ overs: "1.0", maidens: 0, runs: 1 });
    expect(byName["Pranav Joshi"]).toMatchObject({ overs: "1.2", maidens: 0, runs: 0 });
    expect(byName["Lakshya Yadav"]).toMatchObject({ overs: "0.3", maidens: 0, runs: 0 });
    expect(first.total).toMatchObject({ runs: 2, legalBalls: 29, overs: "4.5" });
  });

  it("counts a six off a no-ball and multi-run wides in extras, not as balls faced", () => {
    const balls = [
      ball(1, 1, 1, MUM[0], "Veer Saxena", 6, { extraType: "noball", extraRuns: 1 }),
      ball(2, 1, 1, MUM[0], "Veer Saxena", 0, { extraType: "wide", extraRuns: 3 })
    ];
    const first = aggregate(balls).innings[0];
    expect(first.total.runs).toBe(10);
    expect(first.batting[0]).toMatchObject({ runs: 6, balls: 1, sixes: 1, strikeRate: 600 });
    expect(first.extras).toMatchObject({ total: 4, wides: 3, wideCount: 1, noBalls: 1, noBallCount: 1 });
    expect(first.bowling[0]).toMatchObject({ runs: 10, legalBalls: 0, economy: null });
  });
});

describe("adversarial: partnerships, fall of wickets, charts", () => {
  it("partnership runs and balls sum across wickets including the not-out pair", () => {
    const balls = [
      ball(1, 1, 1, MUM[0], "Veer Saxena", 4),
      ball(2, 1, 1, MUM[0], "Veer Saxena", 1),
      ball(3, 1, 1, MUM[1], "Veer Saxena", 0, { extraType: "wide", extraRuns: 1 }),
      ball(4, 1, 1, MUM[1], "Veer Saxena", 6),
      ball(5, 1, 1, MUM[1], "Veer Saxena", 0, { wicket: true }),
      ball(6, 1, 1, MUM[2], "Veer Saxena", 2, { extraType: "noball", extraRuns: 1 }),
      ball(7, 1, 1, MUM[2], "Veer Saxena", 0, { wicket: true }),
      ball(8, 1, 2, MUM[3], "Rudra Pratap", 3),
      ball(9, 1, 2, MUM[0], "Rudra Pratap", 1)
    ];
    const first = aggregate(balls).innings[0];
    expect(first.total.runs).toBe(19);
    expect(first.partnerships.map((row) => row.wicket)).toEqual([1, 2, 3]);
    expect(first.partnerships.reduce((sum, row) => sum + row.runs, 0)).toBe(first.total.runs);
    const batterBalls = first.batting.reduce((sum, row) => sum + row.balls, 0);
    expect(first.partnerships.reduce((sum, row) => sum + row.balls, 0)).toBe(batterBalls);
    expect(first.partnerships[2].batters).toEqual([MUM[0], MUM[3]]);
    expect(first.batting.filter((row) => row.notOut).map((row) => row.name))
      .toEqual([MUM[0], MUM[3]]);
  });

  it("fall of wickets at the same score keeps order and over notation", () => {
    const balls = [
      ball(1, 1, 1, MUM[0], "Veer Saxena", 4),
      ball(2, 1, 1, MUM[0], "Veer Saxena", 0, { wicket: true }),
      ball(3, 1, 1, MUM[2], "Veer Saxena", 0, { wicket: true }),
      ball(4, 1, 1, MUM[3], "Veer Saxena", 0, { wicket: true }),
      ball(5, 1, 1, MUM[4], "Veer Saxena", 1)
    ];
    const first = aggregate(balls).innings[0];
    expect(first.fallOfWickets).toEqual([
      { wicket: 1, score: 4, batter: MUM[0], over: "0.2" },
      { wicket: 2, score: 4, batter: MUM[2], over: "0.3" },
      { wicket: 3, score: 4, batter: MUM[3], over: "0.4" }
    ]);
    expect(first.partnerships.map((row) => row.runs)).toEqual([4, 0, 0, 1]);
    expect(fallOfWicketsLine(first.fallOfWickets))
      .toContain(`2-4 (${MUM[2]}, 0.3 ov), 3-4 (${MUM[3]}, 0.4 ov)`);
  });

  it("worm and Manhattan for a completed chase that overshoots the target mid-over", () => {
    const balls = [
      ball(1, 1, 1, MUM[0], "Veer Saxena", 6),
      ball(2, 1, 1, MUM[0], "Veer Saxena", 4),
      ball(3, 2, 1, DEL[0], "Yash Thakur", 4),
      ball(4, 2, 1, DEL[0], "Yash Thakur", 1),
      ball(5, 2, 1, DEL[1], "Yash Thakur", 1),
      ball(6, 2, 2, DEL[0], "Kunal Desai", 1),
      ball(7, 2, 2, DEL[1], "Kunal Desai", 6)
    ];
    const stats = aggregate(balls, { currentInnings: 2, target: 11, status: "completed" });
    expect(stats.innings[0].target).toBeNull();
    expect(stats.innings[0].worm.at(-1)).toEqual({ over: 1, runs: 10, wickets: 0 });
    const second = stats.innings[1];
    expect(second.target).toBe(11);
    expect(second.total.runs).toBe(13);
    expect(second.manhattan).toEqual([
      { over: 1, runs: 6, wickets: 0 },
      { over: 2, runs: 7, wickets: 0 }
    ]);
    expect(second.worm).toEqual([
      { over: 0, runs: 0, wickets: 0 },
      { over: 1, runs: 6, wickets: 0 },
      { over: 2, runs: 13, wickets: 0 }
    ]);
  });

  it("fills a missing over in Manhattan and worm instead of dropping its runs", () => {
    const balls = [
      ball(1, 1, 1, MUM[0], "Veer Saxena", 4),
      ball(2, 1, 3, MUM[0], "Veer Saxena", 6)
    ];
    const first = aggregate(balls).innings[0];
    expect(first.manhattan).toEqual([
      { over: 1, runs: 4, wickets: 0 },
      { over: 2, runs: 0, wickets: 0 },
      { over: 3, runs: 6, wickets: 0 }
    ]);
    expect(first.worm.at(-1).runs).toBe(first.total.runs);
  });

  it("sorts shuffled balls by seq before aggregating", () => {
    const ordered = [
      ball(1, 1, 1, MUM[0], "Veer Saxena", 4),
      ball(2, 1, 1, MUM[0], "Veer Saxena", 0, { wicket: true }),
      ball(3, 1, 1, MUM[2], "Veer Saxena", 6)
    ];
    const shuffled = aggregate([ordered[2], ordered[0], ordered[1]]).innings[0];
    expect(shuffled).toEqual(aggregate(ordered).innings[0]);
    expect(shuffled.fallOfWickets[0]).toMatchObject({ score: 4, over: "0.2" });
  });
});

describe("adversarial: order, rounding, overs notation", () => {
  it("batting order follows arrival after wickets under normal strike rotation", () => {
    const balls = [
      ball(1, 1, 1, MUM[0], "Veer Saxena", 1),
      ball(2, 1, 1, MUM[1], "Veer Saxena", 0, { wicket: true }),
      ball(3, 1, 1, MUM[2], "Veer Saxena", 4),
      ball(4, 1, 1, MUM[2], "Veer Saxena", 1),
      ball(5, 1, 1, MUM[0], "Veer Saxena", 0, { wicket: true }),
      ball(6, 1, 1, MUM[3], "Veer Saxena", 2)
    ];
    const first = aggregate(balls).innings[0];
    expect(first.batting.map((row) => [row.order, row.name])).toEqual([
      [1, MUM[0]], [2, MUM[1]], [3, MUM[2]], [4, MUM[3]]
    ]);
    expect(first.didNotBat).toEqual(MUM.slice(4));
  });

  it("rounds strike rate and economy to two decimals at repeating edges", () => {
    const balls = [
      ball(1, 1, 1, MUM[0], "Veer Saxena", 1),
      ball(2, 1, 1, MUM[1], "Veer Saxena", 2),
      ball(3, 1, 1, MUM[1], "Veer Saxena", 0),
      ball(4, 1, 1, MUM[1], "Veer Saxena", 0),
      ball(5, 1, 1, MUM[0], "Veer Saxena", 0),
      ball(6, 1, 1, MUM[0], "Veer Saxena", 0),
      ball(7, 1, 2, MUM[0], "Rudra Pratap", 4),
      ball(8, 1, 2, MUM[0], "Rudra Pratap", 1),
      ball(9, 1, 2, MUM[1], "Rudra Pratap", 1),
      ball(10, 1, 2, MUM[1], "Rudra Pratap", 0),
      ball(11, 1, 2, MUM[1], "Rudra Pratap", 0),
      ball(12, 1, 2, MUM[1], "Rudra Pratap", 0),
      ball(13, 1, 3, MUM[1], "Rudra Pratap", 4)
    ];
    const first = aggregate(balls).innings[0];
    const byName = Object.fromEntries(first.batting.map((row) => [row.name, row]));
    expect(byName[MUM[0]]).toMatchObject({ runs: 6, balls: 5, strikeRate: 120 });
    expect(byName[MUM[1]]).toMatchObject({ runs: 7, balls: 8, strikeRate: 87.5 });
    const third = aggregate([
      ball(1, 1, 1, MUM[0], "Veer Saxena", 1),
      ball(2, 1, 1, MUM[1], "Veer Saxena", 2),
      ball(3, 1, 1, MUM[1], "Veer Saxena", 0),
      ball(4, 1, 1, MUM[1], "Veer Saxena", 0),
      ball(5, 1, 1, MUM[0], "Veer Saxena", 0),
      ball(6, 1, 1, MUM[0], "Veer Saxena", 0)
    ]).innings[0];
    expect(third.batting[0].strikeRate).toBe(33.33);
    expect(third.batting[1].strikeRate).toBe(66.67);
    const bowlers = Object.fromEntries(first.bowling.map((row) => [row.name, row]));
    expect(bowlers["Veer Saxena"].economy).toBe(3);
    expect(bowlers["Rudra Pratap"]).toMatchObject({ legalBalls: 7, runs: 10, economy: 8.57 });
    expect(first.total.runRate).toBe(6);
  });

  it("bowler overs notation 3.4 for 22 legal balls, rolling to 4.0 at 24", () => {
    const make = (count) => Array.from({ length: count }, (_, index) =>
      ball(index + 1, 1, Math.floor(index / 6) + 1, MUM[0], "Veer Saxena", index % 2));
    const at22 = aggregate(make(22)).innings[0];
    expect(at22.bowling[0]).toMatchObject({
      overs: "3.4", legalBalls: 22, runs: 11, economy: 3
    });
    expect(at22.total.overs).toBe("3.4");
    const at23 = aggregate(make(23)).innings[0];
    expect(at23.bowling[0].overs).toBe("3.5");
    const at24 = aggregate(make(24)).innings[0];
    expect(at24.bowling[0].overs).toBe("4.0");
    expect(at24.total.overs).toBe("4.0");
  });

  it("honours firstInningsBattingIndex 1 for empty innings and the chase side", () => {
    const empty = aggregate([], { firstInningsBattingIndex: 1 });
    expect(empty.innings[0].battingTeam.code).toBe("DEL");
    expect(empty.innings[0].didNotBat).toEqual(DEL);
    expect(empty.innings[1].battingTeam.code).toBe("MUM");
    expect(empty.innings[1].didNotBat).toEqual(MUM);
    const played = aggregate([
      ball(1, 1, 1, DEL[0], "Yash Thakur", 4),
      ball(2, 2, 1, MUM[0], "Veer Saxena", 6)
    ], { firstInningsBattingIndex: 1, currentInnings: 2, target: 5 });
    expect(played.innings[0].battingTeam.code).toBe("DEL");
    expect(played.innings[1].battingTeam.code).toBe("MUM");
    expect(played.innings[1].total.runs).toBe(6);
  });

  it("empty match stats shape is exact honest zeros for both innings", () => {
    const stats = aggregate([]);
    expect(Object.keys(stats).sort()).toEqual(
      ["currentInnings", "innings", "matchId", "matchNumber", "status"].sort()
    );
    expect(stats).toMatchObject({
      matchId: "demo", matchNumber: 1, status: "live", currentInnings: 1
    });
    for (const innings of stats.innings) {
      expect(innings.total).toEqual({
        runs: 0, wickets: 0, legalBalls: 0, overs: "0.0", runRate: null
      });
      expect(innings.batting).toEqual([]);
      expect(innings.bowling).toEqual([]);
      expect(innings.fallOfWickets).toEqual([]);
      expect(innings.partnerships).toEqual([]);
      expect(innings.manhattan).toEqual([]);
      expect(innings.worm).toEqual([{ over: 0, runs: 0, wickets: 0 }]);
      expect(innings.didNotBat).toHaveLength(11);
      expect(innings.target).toBeNull();
    }
  });
});

describe("adversarial: stats API isolation and errors", () => {
  beforeAll(async () => {
    await connectDb(process.env.TEST_MONGODB_URI || "");
  });

  beforeEach(async () => {
    await Promise.all([Ball.deleteMany({}), Match.deleteMany({})]);
  });

  afterAll(async () => {
    await disconnectDb();
  });

  it("matchNumber and matchId isolation: only current matchNumber of this match counts", async () => {
    await Ball.insertMany([
      ball(1, 1, 1, MUM[0], "Veer Saxena", 6, { matchNumber: 0 }),
      ball(2, 1, 1, MUM[0], "Veer Saxena", 4, { matchNumber: 1 }),
      ball(3, 1, 1, MUM[0], "Veer Saxena", 6, { matchNumber: 2 }),
      ball(4, 2, 1, DEL[0], "Yash Thakur", 6, { matchNumber: 0 }),
      ball(5, 1, 1, MUM[0], "Veer Saxena", 6, { matchId: "match-2", matchNumber: 1 })
    ]);
    const res = await request(app).get("/api/matches/demo/stats");
    expect(res.status).toBe(200);
    expect(res.body.matchNumber).toBe(1);
    expect(res.body.innings[0].total.runs).toBe(4);
    expect(res.body.innings[0].batting).toHaveLength(2);
    expect(res.body.innings[1].total.runs).toBe(0);
    expect(res.body.innings[1].batting).toEqual([]);
  });

  it("unknown match 404 shape is exactly the error envelope, no innings payload", async () => {
    const res = await request(app).get("/api/matches/nope/stats");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      error: { code: "MATCH_NOT_FOUND", message: "Match not found" }
    });
    expect(res.body.innings).toBeUndefined();
  });

  it("empty match over the API serves the full zero shape", async () => {
    const res = await request(app).get("/api/matches/demo/stats");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ matchId: "demo", matchNumber: 1, currentInnings: 1 });
    expect(res.body.innings).toHaveLength(2);
    for (const innings of res.body.innings) {
      expect(innings.total).toEqual({
        runs: 0, wickets: 0, legalBalls: 0, overs: "0.0", runRate: null
      });
      expect(innings.batting).toEqual([]);
      expect(innings.didNotBat).toHaveLength(11);
      expect(innings.worm).toEqual([{ over: 0, runs: 0, wickets: 0 }]);
    }
    expect(res.body.innings[1].target).toBeNull();
  });
});

describe("adversarial: scorecard SSR edges", () => {
  it("empty match renders both innings switch states with no tables", () => {
    const stats = aggregate([]);
    const first = renderCard(stats, 1);
    expect(first).toContain("MUM 0/0");
    expect(first).toContain("DEL 0/0");
    expect(first).toContain("Innings has not started yet.");
    expect(first).toContain("Extras 0");
    expect(first).toContain("Did not bat:");
    expect(first).not.toContain("Fall of wickets:");
    expect(first).not.toContain("Econ");
    expect(first.match(/aria-pressed="true"/g)).toHaveLength(1);
    const second = renderCard(stats, 2);
    expect(second).toContain("Second innings has not started yet.");
    expect(second).toContain(DEL[0]);
    expect(second.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(second.indexOf('aria-pressed="true"'))
      .toBeGreaterThan(second.indexOf("1st innings"));
  });

  it("invalid selected innings falls back to the first innings without crashing", () => {
    const stats = aggregate([ball(1, 1, 1, MUM[0], "Veer Saxena", 4)]);
    for (const selected of [99, 0, -1, null, undefined]) {
      const html = renderCard(stats, selected);
      expect(html).toContain("Mumbai Meteors");
      expect(html).toContain("4/0");
    }
    expect(renderCard(null, 1)).toContain("Scorecard");
    expect(renderCard({ innings: [] }, 2)).toContain("Scorecard");
    expect(renderCard(null, 1)).not.toContain("aria-pressed");
  });

  it("extras-only card shows dash rates and no run rate", () => {
    const stats = aggregate([
      ball(1, 1, 1, MUM[0], "Veer Saxena", 0, { extraType: "wide", extraRuns: 1 }),
      ball(2, 1, 1, MUM[0], "Veer Saxena", 4, { extraType: "noball", extraRuns: 1 })
    ]);
    const html = renderCard(stats, 1);
    expect(html).toContain("6/0");
    expect(html).toContain("0.0 ov");
    expect(html).not.toContain("RR ");
    expect(html).toContain("Extras 2 (wd 1, nb 1)");
    expect(html).toContain("400.00");
    expect(html).toContain("<td>-</td>");
  });

  it("all-out card has no did-not-bat line and exactly one not-out asterisk", () => {
    const balls = [];
    let seq = 0;
    for (const name of [MUM[0], MUM[2], MUM[3], MUM[4], MUM[5], MUM[6], MUM[7], MUM[8], MUM[9]]) {
      seq += 1;
      balls.push(ball(seq, 1, 1, name, "Veer Saxena", 0, { wicket: true }));
    }
    balls.push(ball(10, 1, 2, MUM[10], "Veer Saxena", 2));
    balls.push(ball(11, 1, 2, MUM[10], "Veer Saxena", 1));
    balls.push(ball(12, 1, 2, MUM[1], "Veer Saxena", 0, { wicket: true }));
    const html = renderCard(aggregate(balls), 1);
    expect(html).toContain("3/10");
    expect(html).not.toContain("Did not bat:");
    expect(html.match(/aria-label="not out"/g)).toHaveLength(1);
    expect(html).toContain(`10-3 (${MUM[1]}, 2.0 ov)`);
    const second = renderCard(aggregate(balls), 2);
    expect(second).toContain("Second innings has not started yet.");
    expect(second).not.toContain(`10-3 (${MUM[1]}, 2.0 ov)`);
  });

  it("helpers handle null and one-sided extras", () => {
    expect(formatRate(0)).toBe("0.00");
    expect(formatRate(undefined)).toBe("-");
    expect(formatRate(83.333)).toBe("83.33");
    expect(extrasLine(null)).toBe("Extras 0");
    expect(extrasLine({ total: 3, wides: 3, wideCount: 2, noBalls: 0, noBallCount: 0, byes: 0, legByes: 0 }))
      .toBe("Extras 3 (wd 3)");
    expect(extrasLine({ total: 1, wides: 0, wideCount: 0, noBalls: 1, noBallCount: 1, byes: 0, legByes: 0 }))
      .toBe("Extras 1 (nb 1)");
    expect(fallOfWicketsLine(null)).toBe("");
    expect(fallOfWicketsLine(undefined)).toBe("");
  });
});
