import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../server/src/app.js";
import { connectDb, disconnectDb } from "../server/src/db.js";
import { Ball, PlayerStats } from "../server/src/models.js";
import { clampPlayersLimit, isValidPlayerNameInput } from "../server/src/routes/players.js";

const app = createApp();
const BASE_TIME = Date.UTC(2026, 11, 20, 10, 0, 0);

const PROFILE_KEYS = [
  "batting",
  "bowling",
  "form",
  "inningsBatted",
  "inningsBowled",
  "matches",
  "name",
  "teamCode",
  "teamName"
];
const BATTING_KEYS = [
  "average",
  "ballsFaced",
  "dismissals",
  "fours",
  "highestScore",
  "notOuts",
  "runs",
  "sixes",
  "strikeRate"
];
const BOWLING_KEYS = [
  "average",
  "economy",
  "legalBalls",
  "overs",
  "runsConceded",
  "strikeRate",
  "wickets"
];
const SCORER_KEYS = [
  "average",
  "ballsFaced",
  "fours",
  "matches",
  "name",
  "notOuts",
  "runs",
  "sixes",
  "strikeRate",
  "teamCode",
  "teamName"
];
const WICKET_KEYS = [
  "average",
  "economy",
  "legalBalls",
  "matches",
  "name",
  "overs",
  "runsConceded",
  "strikeRate",
  "teamCode",
  "teamName",
  "wickets"
];

function ball(seq, innings, batter, bowler, batRuns, opts = {}) {
  const extraType = opts.extraType || "none";
  const extraRuns = opts.extraRuns || 0;
  return {
    matchId: "demo",
    seq,
    matchNumber: 1,
    innings,
    over: 1,
    ballInOver: 1,
    legal: extraType === "none",
    runs: batRuns + extraRuns,
    batRuns,
    extraType,
    extraRuns,
    wicket: Boolean(opts.wicket),
    batter,
    bowler,
    commentary: "Seeded ball.",
    createdAt: new Date(BASE_TIME + seq * 60000)
  };
}

function seededBalls() {
  const balls = [];
  let seq = 0;
  const push = (innings, batter, bowler, runsList, wicketLast = false) => {
    runsList.forEach((runs, index) => {
      seq += 1;
      balls.push(
        ball(seq, innings, batter, bowler, runs, {
          wicket: wicketLast && index === runsList.length - 1
        })
      );
    });
  };
  push(1, "Aarav Shah", "Veer Saxena", [4, 4, 6, 6, 0, 0, 0, 0, 0, 0], true);
  push(1, "Rohan Verma", "Veer Saxena", [6, 6, 4, 4, 0], true);
  push(1, "Ishaan Rao", "Rudra Pratap", [6, 6, 6, 6, 6, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  push(1, "Dev Patel", "Rudra Pratap", [0], true);
  push(1, "Nikhil Menon", "Rudra Pratap", [0], true);
  push(1, "Samar Iqbal", "Pranav Joshi", [0]);
  push(2, "Kabir Singh", "Lakshya Yadav", [6, 6, 6]);
  push(2, "Arjun Malhotra", "Lakshya Yadav", [0], true);
  push(2, "Reyansh Gupta", "Lakshya Yadav", [0], true);
  push(2, "Vihaan Sharma", "Lakshya Yadav", [0], true);
  return balls;
}

async function seed() {
  await Ball.insertMany(seededBalls());
}

async function clearDb() {
  await Promise.all([Ball.deleteMany({}), PlayerStats.deleteMany({})]);
}

beforeAll(async () => {
  await connectDb(process.env.TEST_MONGODB_URI || "");
  await PlayerStats.syncIndexes();
  await Ball.syncIndexes();
}, 180000);

beforeEach(clearDb);
afterEach(clearDb);

afterAll(async () => {
  await clearDb();
  await disconnectDb();
}, 60000);

describe("A8 player profile API", () => {
  it("returns 200 with the exact profile shape and hand-computed figures", async () => {
    await seed();
    const response = await request(app).get("/api/players/Aarav%20Shah");
    expect(response.status).toBe(200);
    expect(Object.keys(response.body)).toEqual(["player"]);
    const player = response.body.player;
    expect(Object.keys(player).sort()).toEqual(PROFILE_KEYS);
    expect(Object.keys(player.batting).sort()).toEqual(BATTING_KEYS);
    expect(Object.keys(player.bowling).sort()).toEqual(BOWLING_KEYS);
    expect(player).toEqual({
      name: "Aarav Shah",
      teamCode: "MUM",
      teamName: "Mumbai Meteors",
      matches: 1,
      inningsBatted: 1,
      inningsBowled: 0,
      batting: {
        runs: 20,
        ballsFaced: 10,
        fours: 2,
        sixes: 2,
        dismissals: 1,
        notOuts: 0,
        strikeRate: 200,
        average: 20,
        highestScore: { runs: 20, notOut: false }
      },
      bowling: {
        wickets: 0,
        legalBalls: 0,
        overs: "0.0",
        runsConceded: 0,
        economy: null,
        average: null,
        strikeRate: null
      },
      form: [
        {
          matchId: "demo",
          matchNumber: 1,
          innings: 1,
          batting: {
            runs: 20,
            ballsFaced: 10,
            fours: 2,
            sixes: 2,
            dismissed: true,
            notOut: false,
            strikeRate: 200
          },
          bowling: null
        }
      ]
    });
  });

  it("resolves lowercase, uppercase and extra-whitespace names", async () => {
    await seed();
    for (const raw of ["aarav%20shah", "AARAV%20SHAH", "%20aarav%20%20shah%20", "AaRaV%20sHaH"]) {
      const response = await request(app).get(`/api/players/${raw}`);
      expect(response.status, raw).toBe(200);
      expect(response.body.player.name).toBe("Aarav Shah");
      expect(response.body.player.batting.runs).toBe(20);
    }
  });

  it("returns a zero profile for a known player with no balls and on an empty archive", async () => {
    const emptyResponse = await request(app).get("/api/players/Om%20Prakash%20Yadav");
    expect(emptyResponse.status).toBe(200);
    expect(emptyResponse.body.player).toEqual({
      name: "Om Prakash Yadav",
      teamCode: "JAI",
      teamName: "Jaipur Jaguars",
      matches: 0,
      inningsBatted: 0,
      inningsBowled: 0,
      batting: {
        runs: 0,
        ballsFaced: 0,
        fours: 0,
        sixes: 0,
        dismissals: 0,
        notOuts: 0,
        strikeRate: null,
        average: null,
        highestScore: null
      },
      bowling: {
        wickets: 0,
        legalBalls: 0,
        overs: "0.0",
        runsConceded: 0,
        economy: null,
        average: null,
        strikeRate: null
      },
      form: []
    });
    await seed();
    const seededResponse = await request(app).get("/api/players/om%20prakash%20yadav");
    expect(seededResponse.status).toBe(200);
    expect(seededResponse.body.player.matches).toBe(0);
    expect(seededResponse.body.player.form).toEqual([]);
  });

  it("keeps a not-out average null over HTTP", async () => {
    await seed();
    const response = await request(app).get("/api/players/Kabir%20Singh");
    expect(response.status).toBe(200);
    expect(response.body.player.batting).toEqual({
      runs: 18,
      ballsFaced: 3,
      fours: 0,
      sixes: 3,
      dismissals: 0,
      notOuts: 1,
      strikeRate: 600,
      average: null,
      highestScore: { runs: 18, notOut: true }
    });
  });

  it("returns 404 PLAYER_NOT_FOUND for well-formed unknown names", async () => {
    await seed();
    for (const raw of ["Ghost%20Player", "A", "Mary-Jane%20O%27Brien", "Aarav", "Shah"]) {
      const response = await request(app).get(`/api/players/${raw}`);
      expect(response.status, raw).toBe(404);
      expect(response.body).toEqual({
        error: { code: "PLAYER_NOT_FOUND", message: "Player not found" }
      });
    }
  });

  it("returns 422 VALIDATION_ERROR for invalid name characters", async () => {
    await seed();
    const invalid = [
      "Aarav123",
      "123",
      "Aarav!",
      "Aarav_Shah",
      "%3Cscript%3E",
      "Aarav%2FShah",
      "Aarav%40Shah",
      ".Aarav",
      "-Aarav"
    ];
    for (const raw of invalid) {
      const response = await request(app).get(`/api/players/${raw}`);
      expect(response.status, raw).toBe(422);
      expect(response.body).toEqual({
        error: {
          code: "VALIDATION_ERROR",
          message: "Player name contains invalid characters"
        }
      });
    }
  });

  it("validates name input at the unit level", () => {
    expect(isValidPlayerNameInput("Aarav Shah")).toBe(true);
    expect(isValidPlayerNameInput("Mary-Jane O'Brien")).toBe(true);
    expect(isValidPlayerNameInput("A. Shah")).toBe(true);
    expect(isValidPlayerNameInput("")).toBe(false);
    expect(isValidPlayerNameInput("   ")).toBe(false);
    expect(isValidPlayerNameInput("Aarav2")).toBe(false);
    expect(isValidPlayerNameInput(null)).toBe(false);
    expect(isValidPlayerNameInput(42)).toBe(false);
  });

  it("heals a stale cache before serving a profile after new balls", async () => {
    await seed();
    const first = await request(app).get("/api/players/Ishaan%20Rao");
    expect(first.status).toBe(200);
    expect(first.body.player.batting.runs).toBe(30);
    const count = await Ball.countDocuments({});
    await Ball.create(ball(count + 1, 1, "Ishaan Rao", "Rudra Pratap", 6));
    const second = await request(app).get("/api/players/Ishaan%20Rao");
    expect(second.status).toBe(200);
    expect(second.body.player.batting.runs).toBe(36);
    expect(second.body.player.batting.ballsFaced).toBe(16);
    expect(second.body.player.batting.sixes).toBe(6);
  });

  it("heals a corrupted stale cache row before serving a profile", async () => {
    await seed();
    await request(app).get("/api/players");
    await PlayerStats.updateOne(
      { name: "Aarav Shah" },
      { $set: { "batting.runs": 999, sourceBallCount: 0 } }
    );
    const response = await request(app).get("/api/players/Aarav%20Shah");
    expect(response.status).toBe(200);
    expect(response.body.player.batting.runs).toBe(20);
    const doc = await PlayerStats.findOne({ name: "Aarav Shah" }).lean();
    expect(doc.batting.runs).toBe(20);
    expect(doc.sourceBallCount).toBe(seededBalls().length);
  });
});

describe("A8 top players list API", () => {
  it("returns empty lists with the default limit on an empty archive", async () => {
    const response = await request(app).get("/api/players");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ topScorers: [], topWicketTakers: [], limit: 10 });
    expect(await PlayerStats.countDocuments({})).toBe(66);
  });

  it("orders scorers by runs then strike rate with exact entry shape", async () => {
    await seed();
    const response = await request(app).get("/api/players");
    expect(response.status).toBe(200);
    expect(Object.keys(response.body).sort()).toEqual(["limit", "topScorers", "topWicketTakers"]);
    expect(response.body.limit).toBe(10);
    for (const entry of response.body.topScorers) {
      expect(Object.keys(entry).sort()).toEqual(SCORER_KEYS);
    }
    expect(response.body.topScorers).toEqual([
      {
        name: "Ishaan Rao",
        teamCode: "MUM",
        teamName: "Mumbai Meteors",
        matches: 1,
        runs: 30,
        ballsFaced: 15,
        fours: 0,
        sixes: 5,
        strikeRate: 200,
        average: null,
        notOuts: 1
      },
      {
        name: "Rohan Verma",
        teamCode: "MUM",
        teamName: "Mumbai Meteors",
        matches: 1,
        runs: 20,
        ballsFaced: 5,
        fours: 2,
        sixes: 2,
        strikeRate: 400,
        average: 20,
        notOuts: 0
      },
      {
        name: "Aarav Shah",
        teamCode: "MUM",
        teamName: "Mumbai Meteors",
        matches: 1,
        runs: 20,
        ballsFaced: 10,
        fours: 2,
        sixes: 2,
        strikeRate: 200,
        average: 20,
        notOuts: 0
      },
      {
        name: "Kabir Singh",
        teamCode: "DEL",
        teamName: "Delhi Dynamos",
        matches: 1,
        runs: 18,
        ballsFaced: 3,
        fours: 0,
        sixes: 3,
        strikeRate: 600,
        average: null,
        notOuts: 1
      }
    ]);
  });

  it("orders wicket-takers by wickets then economy with exact entry shape", async () => {
    await seed();
    const response = await request(app).get("/api/players");
    expect(response.status).toBe(200);
    for (const entry of response.body.topWicketTakers) {
      expect(Object.keys(entry).sort()).toEqual(WICKET_KEYS);
    }
    expect(response.body.topWicketTakers).toEqual([
      {
        name: "Lakshya Yadav",
        teamCode: "DEL",
        teamName: "Delhi Dynamos",
        matches: 1,
        wickets: 3,
        legalBalls: 6,
        overs: "1.0",
        runsConceded: 18,
        economy: 18,
        average: 6,
        strikeRate: 2
      },
      {
        name: "Rudra Pratap",
        teamCode: "DEL",
        teamName: "Delhi Dynamos",
        matches: 1,
        wickets: 2,
        legalBalls: 17,
        overs: "2.5",
        runsConceded: 30,
        economy: 10.59,
        average: 15,
        strikeRate: 8.5
      },
      {
        name: "Veer Saxena",
        teamCode: "DEL",
        teamName: "Delhi Dynamos",
        matches: 1,
        wickets: 2,
        legalBalls: 15,
        overs: "2.3",
        runsConceded: 40,
        economy: 16,
        average: 20,
        strikeRate: 7.5
      }
    ]);
  });

  it("excludes zero-run batters and wicketless bowlers from both lists", async () => {
    await seed();
    const response = await request(app).get("/api/players?limit=50");
    expect(response.status).toBe(200);
    const scorerNames = response.body.topScorers.map((entry) => entry.name);
    const bowlerNames = response.body.topWicketTakers.map((entry) => entry.name);
    expect(scorerNames).toHaveLength(4);
    expect(bowlerNames).toHaveLength(3);
    for (const name of ["Samar Iqbal", "Dev Patel", "Nikhil Menon", "Om Prakash Yadav"]) {
      expect(scorerNames).not.toContain(name);
    }
    expect(bowlerNames).not.toContain("Pranav Joshi");
    expect(bowlerNames).not.toContain("Om Prakash Yadav");
    for (const entry of response.body.topScorers) expect(entry.runs).toBeGreaterThan(0);
    for (const entry of response.body.topWicketTakers) expect(entry.wickets).toBeGreaterThan(0);
  });

  it.each([
    [undefined, 10],
    ["", 10],
    ["abc", 10],
    ["0", 1],
    ["-5", 1],
    ["1", 1],
    ["2.9", 2],
    ["10", 10],
    ["50", 50],
    ["51", 50],
    ["999", 50]
  ])("clampPlayersLimit(%s) returns %s", (raw, expected) => {
    expect(clampPlayersLimit(raw)).toBe(expected);
  });

  it("applies clamped limits over HTTP to both lists", async () => {
    await seed();
    const cases = [
      ["/api/players?limit=0", 1, 1, 1],
      ["/api/players?limit=-5", 1, 1, 1],
      ["/api/players?limit=2", 2, 2, 2],
      ["/api/players?limit=2.9", 2, 2, 2],
      ["/api/players?limit=abc", 10, 4, 3],
      ["/api/players?limit=", 10, 4, 3],
      ["/api/players?limit=999", 50, 4, 3],
      ["/api/players?limit=50", 50, 4, 3]
    ];
    for (const [url, limit, scorers, bowlers] of cases) {
      const response = await request(app).get(url);
      expect(response.status, url).toBe(200);
      expect(response.body.limit, url).toBe(limit);
      expect(response.body.topScorers, url).toHaveLength(scorers);
      expect(response.body.topWicketTakers, url).toHaveLength(bowlers);
    }
    const one = await request(app).get("/api/players?limit=1");
    expect(one.body.topScorers[0].name).toBe("Ishaan Rao");
    expect(one.body.topWicketTakers[0].name).toBe("Lakshya Yadav");
  });
});
