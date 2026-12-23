import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../server/src/app.js";
import { connectDb, disconnectDb } from "../server/src/db.js";
import { Ball, Match } from "../server/src/models.js";
import { aggregateMatchStats } from "../server/src/services/match-stats.js";
import { TEAM_POOL } from "../server/src/engine/teams.js";

const app = createApp();
const TEAMS = [TEAM_POOL[0], TEAM_POOL[1]];

function ball(seq, innings, over, batter, bowler, batRuns, opts = {}) {
  const extraType = opts.extraType || "none";
  const extraRuns = opts.extraRuns || 0;
  return {
    matchId: "demo",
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

function seededBalls() {
  return [
    ball(1, 1, 1, "Aarav Shah", "Veer Saxena", 4),
    ball(2, 1, 1, "Aarav Shah", "Veer Saxena", 1),
    ball(3, 1, 1, "Rohan Verma", "Veer Saxena", 6),
    ball(4, 1, 1, "Rohan Verma", "Veer Saxena", 0, { extraType: "wide", extraRuns: 1 }),
    ball(5, 1, 1, "Rohan Verma", "Veer Saxena", 0, { wicket: true }),
    ball(6, 1, 1, "Ishaan Rao", "Veer Saxena", 2),
    ball(7, 1, 1, "Ishaan Rao", "Veer Saxena", 1, { extraType: "noball", extraRuns: 1 }),
    ball(8, 1, 1, "Ishaan Rao", "Veer Saxena", 0),
    ball(9, 1, 2, "Aarav Shah", "Rudra Pratap", 6),
    ball(10, 1, 2, "Aarav Shah", "Rudra Pratap", 4),
    ball(11, 1, 2, "Aarav Shah", "Rudra Pratap", 1),
    ball(12, 1, 2, "Ishaan Rao", "Rudra Pratap", 3),
    ball(13, 1, 2, "Aarav Shah", "Rudra Pratap", 0, { wicket: true }),
    ball(14, 1, 2, "Dev Patel", "Rudra Pratap", 2),
    ball(16, 2, 1, "Kabir Singh", "Yash Thakur", 4),
    ball(17, 2, 1, "Kabir Singh", "Yash Thakur", 0, { extraType: "wide", extraRuns: 1 }),
    ball(18, 2, 1, "Kabir Singh", "Yash Thakur", 1),
    ball(19, 2, 1, "Arjun Malhotra", "Yash Thakur", 0, { wicket: true }),
    ball(20, 2, 1, "Reyansh Gupta", "Yash Thakur", 6)
  ];
}

function aggregate(balls, overrides = {}) {
  return aggregateMatchStats({
    matchId: "demo",
    matchNumber: 1,
    status: "live",
    currentInnings: 2,
    teams: TEAMS,
    firstInningsBattingIndex: 0,
    target: 33,
    balls,
    ...overrides
  });
}

describe("match stats aggregation", () => {
  it("hand-checks the first innings batting card with extras maths", () => {
    const stats = aggregate(seededBalls());
    const first = stats.innings[0];
    expect(first.battingTeam).toEqual({ code: "MUM", name: "Mumbai Meteors" });
    expect(first.bowlingTeam).toEqual({ code: "DEL", name: "Delhi Dynamos" });
    expect(first.total).toEqual({
      runs: 32,
      wickets: 2,
      legalBalls: 12,
      overs: "2.0",
      runRate: 16
    });
    expect(first.batting).toEqual([
      {
        order: 1,
        name: "Aarav Shah",
        runs: 16,
        balls: 6,
        fours: 2,
        sixes: 1,
        strikeRate: 266.67,
        dismissal: "b Rudra Pratap",
        notOut: false,
        didNotBat: false
      },
      {
        order: 2,
        name: "Rohan Verma",
        runs: 6,
        balls: 2,
        fours: 0,
        sixes: 1,
        strikeRate: 300,
        dismissal: "b Veer Saxena",
        notOut: false,
        didNotBat: false
      },
      {
        order: 3,
        name: "Ishaan Rao",
        runs: 6,
        balls: 4,
        fours: 0,
        sixes: 0,
        strikeRate: 150,
        dismissal: "not out",
        notOut: true,
        didNotBat: false
      },
      {
        order: 4,
        name: "Dev Patel",
        runs: 2,
        balls: 1,
        fours: 0,
        sixes: 0,
        strikeRate: 200,
        dismissal: "not out",
        notOut: true,
        didNotBat: false
      }
    ]);
    expect(first.extras).toEqual({
      total: 2,
      wides: 1,
      wideCount: 1,
      noBalls: 1,
      noBallCount: 1,
      byes: 0,
      legByes: 0
    });
    const battingRuns = first.batting.reduce((sum, row) => sum + row.runs, 0);
    expect(battingRuns + first.extras.total).toBe(first.total.runs);
    expect(first.didNotBat).toEqual([
      "Nikhil Menon",
      "Samar Iqbal",
      "Varun Nair",
      "Aditya Kulkarni",
      "Rahul Bhosale",
      "Kunal Desai",
      "Yash Thakur"
    ]);
  });

  it("hand-checks bowling, fall of wickets and partnerships", () => {
    const first = aggregate(seededBalls()).innings[0];
    expect(first.bowling).toEqual([
      {
        name: "Veer Saxena",
        overs: "1.0",
        legalBalls: 6,
        maidens: 0,
        runs: 16,
        wickets: 1,
        economy: 16
      },
      {
        name: "Rudra Pratap",
        overs: "1.0",
        legalBalls: 6,
        maidens: 0,
        runs: 16,
        wickets: 1,
        economy: 16
      }
    ]);
    expect(first.fallOfWickets).toEqual([
      { wicket: 1, score: 12, batter: "Rohan Verma", over: "0.4" },
      { wicket: 2, score: 30, batter: "Aarav Shah", over: "1.5" }
    ]);
    expect(first.partnerships).toEqual([
      { wicket: 1, batters: ["Aarav Shah", "Rohan Verma"], runs: 12, balls: 4 },
      { wicket: 2, batters: ["Aarav Shah", "Ishaan Rao"], runs: 18, balls: 8 },
      { wicket: 3, batters: ["Ishaan Rao", "Dev Patel"], runs: 2, balls: 1 }
    ]);
    const partnershipRuns = first.partnerships.reduce((sum, row) => sum + row.runs, 0);
    expect(partnershipRuns).toBe(first.total.runs);
  });

  it("manhattan sums to the total and the worm ends at the total", () => {
    const stats = aggregate(seededBalls());
    for (const innings of stats.innings) {
      const manhattanRuns = innings.manhattan.reduce((sum, row) => sum + row.runs, 0);
      const manhattanWickets = innings.manhattan.reduce((sum, row) => sum + row.wickets, 0);
      expect(manhattanRuns).toBe(innings.total.runs);
      expect(manhattanWickets).toBe(innings.total.wickets);
      expect(innings.worm[0]).toEqual({ over: 0, runs: 0, wickets: 0 });
      const last = innings.worm[innings.worm.length - 1];
      expect(last.runs).toBe(innings.total.runs);
      expect(last.wickets).toBe(innings.total.wickets);
    }
    expect(stats.innings[0].manhattan).toEqual([
      { over: 1, runs: 16, wickets: 1 },
      { over: 2, runs: 16, wickets: 1 }
    ]);
    expect(stats.innings[0].worm).toEqual([
      { over: 0, runs: 0, wickets: 0 },
      { over: 1, runs: 16, wickets: 1 },
      { over: 2, runs: 32, wickets: 2 }
    ]);
  });

  it("hand-checks a partial second innings chase", () => {
    const second = aggregate(seededBalls()).innings[1];
    expect(second.battingTeam.code).toBe("DEL");
    expect(second.target).toBe(33);
    expect(second.total).toEqual({
      runs: 12,
      wickets: 1,
      legalBalls: 4,
      overs: "0.4",
      runRate: 18
    });
    expect(second.batting.map((row) => [row.name, row.runs, row.balls, row.strikeRate, row.notOut])).toEqual([
      ["Kabir Singh", 5, 2, 250, true],
      ["Arjun Malhotra", 0, 1, 0, false],
      ["Reyansh Gupta", 6, 1, 600, true]
    ]);
    expect(second.bowling).toEqual([
      {
        name: "Yash Thakur",
        overs: "0.4",
        legalBalls: 4,
        maidens: 0,
        runs: 12,
        wickets: 1,
        economy: 18
      }
    ]);
    expect(second.fallOfWickets).toEqual([
      { wicket: 1, score: 6, batter: "Arjun Malhotra", over: "0.3" }
    ]);
    expect(second.partnerships).toEqual([
      { wicket: 1, batters: ["Kabir Singh", "Arjun Malhotra"], runs: 6, balls: 3 },
      { wicket: 2, batters: ["Kabir Singh", "Reyansh Gupta"], runs: 6, balls: 1 }
    ]);
    expect(second.didNotBat).toHaveLength(8);
    expect(second.didNotBat[0]).toBe("Vihaan Sharma");
  });

  it("counts a maiden only for a complete scoreless over", () => {
    const balls = [];
    for (let index = 0; index < 6; index += 1) {
      balls.push(ball(index + 1, 1, 1, "Aarav Shah", "Veer Saxena", 0));
    }
    balls.push(ball(7, 1, 2, "Aarav Shah", "Rudra Pratap", 0, { extraType: "wide", extraRuns: 1 }));
    for (let index = 0; index < 6; index += 1) {
      balls.push(ball(8 + index, 1, 2, "Aarav Shah", "Rudra Pratap", 0));
    }
    balls.push(ball(14, 1, 3, "Aarav Shah", "Veer Saxena", 0));
    const first = aggregate(balls).innings[0];
    expect(first.bowling[0]).toMatchObject({ name: "Veer Saxena", overs: "1.1", maidens: 1, runs: 0, economy: 0 });
    expect(first.bowling[1]).toMatchObject({ name: "Rudra Pratap", overs: "1.0", maidens: 0, runs: 1, economy: 1 });
    expect(first.total.runs).toBe(1);
    expect(first.batting[0]).toMatchObject({ name: "Aarav Shah", runs: 0, balls: 13, notOut: true });
    expect(first.batting[1]).toMatchObject({
      name: "Rohan Verma",
      runs: 0,
      balls: 0,
      strikeRate: null,
      dismissal: "not out",
      notOut: true
    });
    expect(first.didNotBat).toHaveLength(9);
    expect(first.didNotBat).not.toContain("Rohan Verma");
  });

  it("returns honest zeros for an innings that has not started", () => {
    const stats = aggregate(seededBalls().filter((entry) => entry.innings === 1));
    const second = stats.innings[1];
    expect(second.battingTeam.code).toBe("DEL");
    expect(second.total).toEqual({
      runs: 0,
      wickets: 0,
      legalBalls: 0,
      overs: "0.0",
      runRate: null
    });
    expect(second.batting).toEqual([]);
    expect(second.bowling).toEqual([]);
    expect(second.extras).toEqual({
      total: 0,
      wides: 0,
      wideCount: 0,
      noBalls: 0,
      noBallCount: 0,
      byes: 0,
      legByes: 0
    });
    expect(second.fallOfWickets).toEqual([]);
    expect(second.partnerships).toEqual([]);
    expect(second.manhattan).toEqual([]);
    expect(second.worm).toEqual([{ over: 0, runs: 0, wickets: 0 }]);
    expect(second.didNotBat).toEqual(TEAM_POOL[1].players);
  });

  it("returns honest zeros for a match with no balls at all", () => {
    const stats = aggregate([], { currentInnings: 1, target: null });
    expect(stats.innings[0].total.runs).toBe(0);
    expect(stats.innings[0].didNotBat).toEqual(TEAM_POOL[0].players);
    expect(stats.innings[1].target).toBeNull();
  });
});

describe("GET /api/matches/:id/stats", () => {
  beforeAll(async () => {
    await connectDb(process.env.TEST_MONGODB_URI || "");
  });

  beforeEach(async () => {
    await Promise.all([Ball.deleteMany({}), Match.deleteMany({})]);
  });

  afterAll(async () => {
    await disconnectDb();
  });

  it("serves seeded stats for the current matchNumber only", async () => {
    await Ball.insertMany([
      ...seededBalls(),
      ball(100, 1, 1, "Aarav Shah", "Veer Saxena", 6, { matchNumber: 0 })
    ]);
    const res = await request(app).get("/api/matches/demo/stats");
    expect(res.status).toBe(200);
    expect(res.body.matchId).toBe("demo");
    expect(res.body.matchNumber).toBe(1);
    expect(res.body.innings).toHaveLength(2);
    expect(res.body.innings[0].total.runs).toBe(32);
    expect(res.body.innings[1].total.runs).toBe(12);
  });

  it("serves honest zeros before the first ball", async () => {
    const res = await request(app).get("/api/matches/demo/stats");
    expect(res.status).toBe(200);
    expect(res.body.innings[0].total).toMatchObject({ runs: 0, wickets: 0, overs: "0.0" });
    expect(res.body.innings[0].batting).toEqual([]);
    expect(res.body.innings[1].didNotBat).toHaveLength(11);
  });

  it("returns 404 MATCH_NOT_FOUND for an unknown match", async () => {
    const res = await request(app).get("/api/matches/nope/stats");
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("MATCH_NOT_FOUND");
  });
});
