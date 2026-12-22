import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../server/src/app.js";
import { config } from "../server/src/config.js";
import { connectDb, disconnectDb } from "../server/src/db.js";
import { MatchResult } from "../server/src/models.js";
import { clampResultsLimit } from "../server/src/routes/tournament.js";
import {
  FULL_INNINGS_LEGAL_BALLS,
  POINTS_PER_TIE,
  POINTS_PER_WIN,
  computePointsTable,
  effectiveLegalBalls
} from "../server/src/services/points-table.js";

const app = createApp();
const originalTournamentEnabled = config.tournamentEnabled;

const TEAM_NAMES = {
  MUM: "Mumbai Meteors",
  DEL: "Delhi Dynamos",
  BLR: "Bengaluru Bolts",
  HYD: "Hyderabad Hawks",
  KOL: "Kolkata Comets",
  JAI: "Jaipur Jaguars"
};

const TABLE_ROW_KEYS = [
  "lost",
  "netRunRate",
  "played",
  "points",
  "position",
  "teamCode",
  "teamName",
  "tied",
  "won"
];

function inn(teamCode, runs, wickets, legalBalls) {
  return {
    teamCode,
    teamName: TEAM_NAMES[teamCode],
    runs,
    wickets,
    legalBalls,
    overs: legalBalls === null || legalBalls === undefined
      ? null
      : `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`
  };
}

function pureResult(first, second, winnerCode, tied = false) {
  return {
    teamCodes: [first.teamCode, second.teamCode],
    innings: [first, second],
    winnerCode,
    tied
  };
}

function row(position, teamCode, played, won, lost, tied, points, netRunRate) {
  return {
    position,
    teamCode,
    teamName: TEAM_NAMES[teamCode],
    played,
    won,
    lost,
    tied,
    points,
    netRunRate
  };
}

function seedDoc(matchNumber, overrides = {}) {
  return {
    matchId: "demo",
    matchNumber,
    teamCodes: ["MUM", "DEL"],
    innings: [inn("MUM", 180, 6, 120), inn("DEL", 150, 8, 120)],
    winnerCode: "MUM",
    tied: false,
    marginType: "runs",
    marginValue: 30,
    target: 181,
    resultText: "Mumbai Meteors won by 30 runs",
    completedAt: new Date(Date.UTC(2026, 11, 20, 10, matchNumber)),
    ...overrides
  };
}

async function seedResults(count) {
  await MatchResult.insertMany(
    Array.from({ length: count }, (_, index) => seedDoc(index + 1))
  );
}

function resultNumbers(body) {
  return body.results.map((result) => result.matchNumber);
}

beforeAll(async () => {
  await connectDb(process.env.TEST_MONGODB_URI || "");
  await MatchResult.syncIndexes();
}, 180000);

beforeEach(async () => {
  config.tournamentEnabled = originalTournamentEnabled;
  await MatchResult.deleteMany({});
});

afterEach(async () => {
  config.tournamentEnabled = originalTournamentEnabled;
  await MatchResult.deleteMany({});
});

afterAll(async () => {
  config.tournamentEnabled = originalTournamentEnabled;
  await MatchResult.deleteMany({});
  await disconnectDb();
}, 60000);

describe("S11 points table maths", () => {
  it("exports the scoring constants and effectiveLegalBalls rules", () => {
    expect(FULL_INNINGS_LEGAL_BALLS).toBe(120);
    expect(POINTS_PER_WIN).toBe(2);
    expect(POINTS_PER_TIE).toBe(1);
    expect(effectiveLegalBalls({ wickets: 10, legalBalls: 60 })).toBe(120);
    expect(effectiveLegalBalls({ wickets: 10, legalBalls: 120 })).toBe(120);
    expect(effectiveLegalBalls({ wickets: 9, legalBalls: 60 })).toBe(60);
    expect(effectiveLegalBalls({ wickets: 3, legalBalls: 90 })).toBe(90);
    expect(effectiveLegalBalls({ wickets: 5, legalBalls: null })).toBeNull();
    expect(effectiveLegalBalls({ wickets: 5 })).toBeNull();
    expect(effectiveLegalBalls(null)).toBeNull();
    expect(effectiveLegalBalls(undefined)).toBeNull();
  });

  it("computes a win by runs with 2 points and exact NRR", () => {
    const table = computePointsTable([
      pureResult(inn("MUM", 180, 6, 120), inn("DEL", 150, 8, 120), "MUM")
    ]);
    expect(table).toEqual([
      row(1, "MUM", 1, 1, 0, 0, 2, 1.5),
      row(2, "DEL", 1, 0, 1, 0, 0, -1.5)
    ]);
  });

  it("computes a win by wickets in a chase with 2 points and exact NRR", () => {
    const table = computePointsTable([
      pureResult(inn("BLR", 120, 8, 120), inn("HYD", 121, 3, 90), "HYD")
    ]);
    expect(table).toEqual([
      row(1, "HYD", 1, 1, 0, 0, 2, 2.067),
      row(2, "BLR", 1, 0, 1, 0, 0, -2.067)
    ]);
  });

  it("computes a tie as 1 point each with zero NRR", () => {
    const table = computePointsTable([
      pureResult(inn("MUM", 150, 7, 120), inn("DEL", 150, 9, 120), null, true)
    ]);
    expect(table).toEqual([
      row(1, "DEL", 1, 0, 0, 1, 1, 0),
      row(2, "MUM", 1, 0, 0, 1, 1, 0)
    ]);
  });

  it("sorts by points desc before NRR desc", () => {
    const table = computePointsTable([
      pureResult(inn("MUM", 120, 5, 120), inn("DEL", 119, 8, 120), "MUM"),
      pureResult(inn("MUM", 120, 5, 120), inn("BLR", 119, 8, 120), "MUM"),
      pureResult(inn("HYD", 200, 5, 120), inn("KOL", 100, 8, 120), "HYD")
    ]);
    expect(table).toEqual([
      row(1, "MUM", 2, 2, 0, 0, 4, 0.05),
      row(2, "HYD", 1, 1, 0, 0, 2, 5),
      row(3, "BLR", 1, 0, 1, 0, 0, -0.05),
      row(4, "DEL", 1, 0, 1, 0, 0, -0.05),
      row(5, "KOL", 1, 0, 1, 0, 0, -5)
    ]);
  });

  it("sorts equal points by NRR desc", () => {
    const table = computePointsTable([
      pureResult(inn("DEL", 120, 5, 120), inn("MUM", 119, 8, 120), "DEL"),
      pureResult(inn("KOL", 200, 5, 120), inn("HYD", 100, 8, 120), "KOL")
    ]);
    expect(table).toEqual([
      row(1, "KOL", 1, 1, 0, 0, 2, 5),
      row(2, "DEL", 1, 1, 0, 0, 2, 0.05),
      row(3, "MUM", 1, 0, 1, 0, 0, -0.05),
      row(4, "HYD", 1, 0, 1, 0, 0, -5)
    ]);
  });

  it("sorts equal points and NRR by wins desc then teamCode asc", () => {
    const table = computePointsTable([
      pureResult(inn("KOL", 150, 6, 120), inn("MUM", 100, 8, 120), "KOL"),
      pureResult(inn("MUM", 150, 6, 120), inn("KOL", 100, 8, 120), "MUM"),
      pureResult(inn("HYD", 150, 6, 120), inn("DEL", 150, 8, 120), null, true),
      pureResult(inn("HYD", 150, 6, 120), inn("BLR", 150, 8, 120), null, true)
    ]);
    expect(table).toEqual([
      row(1, "KOL", 2, 1, 1, 0, 2, 0),
      row(2, "MUM", 2, 1, 1, 0, 2, 0),
      row(3, "HYD", 2, 0, 0, 2, 2, 0),
      row(4, "BLR", 1, 0, 0, 1, 1, 0),
      row(5, "DEL", 1, 0, 0, 1, 1, 0)
    ]);
  });

  it("returns an empty table for an empty archive", () => {
    expect(computePointsTable([])).toEqual([]);
  });
});

describe("S11 net run rate rules", () => {
  it("counts an all-out innings as the full 120 balls for both sides", () => {
    const table = computePointsTable([
      pureResult(inn("MUM", 100, 10, 60), inn("DEL", 101, 5, 120), "DEL"),
      pureResult(inn("BLR", 180, 6, 120), inn("HYD", 90, 10, 60), "BLR")
    ]);
    expect(table).toEqual([
      row(1, "BLR", 1, 1, 0, 0, 2, 4.5),
      row(2, "DEL", 1, 1, 0, 0, 2, 0.05),
      row(3, "MUM", 1, 0, 1, 0, 0, -0.05),
      row(4, "HYD", 1, 0, 1, 0, 0, -4.5)
    ]);
  });

  it("counts actual balls for a chase that finishes early", () => {
    const table = computePointsTable([
      pureResult(inn("KOL", 100, 9, 120), inn("JAI", 101, 2, 60), "JAI")
    ]);
    expect(table).toEqual([
      row(1, "JAI", 1, 1, 0, 0, 2, 5.1),
      row(2, "KOL", 1, 0, 1, 0, 0, -5.1)
    ]);
  });

  it("rounds NRR to 3 decimal places", () => {
    const table = computePointsTable([
      pureResult(inn("DEL", 99, 8, 120), inn("MUM", 100, 4, 90), "MUM")
    ]);
    expect(table).toEqual([
      row(1, "MUM", 1, 1, 0, 0, 2, 1.717),
      row(2, "DEL", 1, 0, 1, 0, 0, -1.717)
    ]);
  });

  it("normalizes a tiny negative NRR that rounds to zero instead of returning -0", () => {
    const ties = Array.from({ length: 100 }, () =>
      pureResult(inn("MUM", 100, 5, 120), inn("DEL", 100, 5, 120), null, true)
    );
    const table = computePointsTable([
      ...ties,
      pureResult(inn("MUM", 100, 5, 120), inn("DEL", 101, 5, 120), "DEL")
    ]);
    expect(table).toEqual([
      row(1, "DEL", 101, 1, 0, 100, 102, 0),
      row(2, "MUM", 101, 0, 1, 100, 100, 0)
    ]);
    expect(Object.is(table[0].netRunRate, 0)).toBe(true);
    expect(Object.is(table[1].netRunRate, 0)).toBe(true);
    expect(Object.is(table[1].netRunRate, -0)).toBe(false);
  });

  it("counts legacy null or missing legalBalls for played, W/L and points but excludes both innings from NRR", () => {
    const missingBalls = inn("KOL", 160, 6, null);
    delete missingBalls.legalBalls;
    const table = computePointsTable([
      pureResult(inn("MUM", 180, 6, null), inn("DEL", 150, 8, 120), "MUM"),
      pureResult(inn("MUM", 120, 5, 120), inn("BLR", 119, 8, 120), "MUM"),
      pureResult(missingBalls, inn("JAI", 140, 8, 120), "KOL")
    ]);
    expect(table).toEqual([
      row(1, "MUM", 2, 2, 0, 0, 4, 0.05),
      row(2, "KOL", 1, 1, 0, 0, 2, 0),
      row(3, "DEL", 1, 0, 1, 0, 0, 0),
      row(4, "JAI", 1, 0, 1, 0, 0, 0),
      row(5, "BLR", 1, 0, 1, 0, 0, -0.05)
    ]);
  });
});

describe("S11 tournament API", () => {
  it("returns 200 with an empty table and empty results for an empty archive", async () => {
    const tableResponse = await request(app).get("/api/tournament/table");
    expect(tableResponse.status).toBe(200);
    expect(tableResponse.body).toEqual({
      table: [],
      tournamentEnabled: config.tournamentEnabled
    });
    expect(typeof tableResponse.body.tournamentEnabled).toBe("boolean");

    const resultsResponse = await request(app).get("/api/tournament/results");
    expect(resultsResponse.status).toBe(200);
    expect(resultsResponse.body).toEqual({
      results: [],
      tournamentEnabled: config.tournamentEnabled
    });
    expect(typeof resultsResponse.body.tournamentEnabled).toBe("boolean");
  });

  it("serves both endpoints with the tournamentEnabled flag whether the tournament is enabled or not", async () => {
    config.tournamentEnabled = false;
    const disabledTable = await request(app).get("/api/tournament/table");
    expect(disabledTable.status).toBe(200);
    expect(disabledTable.body).toEqual({ table: [], tournamentEnabled: false });
    const disabledResults = await request(app).get("/api/tournament/results");
    expect(disabledResults.status).toBe(200);
    expect(disabledResults.body).toEqual({ results: [], tournamentEnabled: false });

    config.tournamentEnabled = true;
    const enabledTable = await request(app).get("/api/tournament/table");
    expect(enabledTable.status).toBe(200);
    expect(enabledTable.body).toEqual({ table: [], tournamentEnabled: true });
    const enabledResults = await request(app).get("/api/tournament/results");
    expect(enabledResults.status).toBe(200);
    expect(enabledResults.body).toEqual({ results: [], tournamentEnabled: true });
  });

  it("returns table rows with the exact API shape from seeded results", async () => {
    await MatchResult.create([
      seedDoc(1),
      seedDoc(2, {
        teamCodes: ["BLR", "HYD"],
        innings: [inn("BLR", 120, 8, 120), inn("HYD", 121, 3, 90)],
        winnerCode: "HYD",
        marginType: "wickets",
        marginValue: 7,
        target: 121,
        resultText: "Hyderabad Hawks won by 7 wickets"
      })
    ]);

    const response = await request(app).get("/api/tournament/table");
    expect(response.status).toBe(200);
    expect(Object.keys(response.body).sort()).toEqual(["table", "tournamentEnabled"]);
    expect(response.body.tournamentEnabled).toBe(config.tournamentEnabled);
    expect(typeof response.body.tournamentEnabled).toBe("boolean");
    for (const tableRow of response.body.table) {
      expect(Object.keys(tableRow).sort()).toEqual(TABLE_ROW_KEYS);
    }
    expect(response.body.table).toEqual([
      row(1, "HYD", 1, 1, 0, 0, 2, 2.067),
      row(2, "MUM", 1, 1, 0, 0, 2, 1.5),
      row(3, "DEL", 1, 0, 1, 0, 0, -1.5),
      row(4, "BLR", 1, 0, 1, 0, 0, -2.067)
    ]);
  });

  it("counts a seeded legacy null legalBalls result in the table with zero NRR", async () => {
    await MatchResult.create(seedDoc(1, {
      innings: [inn("MUM", 180, 6, null), inn("DEL", 150, 8, 120)]
    }));

    const tableResponse = await request(app).get("/api/tournament/table");
    expect(tableResponse.status).toBe(200);
    expect(Object.keys(tableResponse.body).sort()).toEqual(["table", "tournamentEnabled"]);
    expect(tableResponse.body.tournamentEnabled).toBe(config.tournamentEnabled);
    expect(tableResponse.body.table).toEqual([
      row(1, "MUM", 1, 1, 0, 0, 2, 0),
      row(2, "DEL", 1, 0, 1, 0, 0, 0)
    ]);

    const resultsResponse = await request(app).get("/api/tournament/results");
    expect(resultsResponse.status).toBe(200);
    expect(resultsResponse.body.results).toHaveLength(1);
    expect(resultsResponse.body.results[0].innings[0].legalBalls).toBeNull();
    expect(resultsResponse.body.results[0].innings[1].legalBalls).toBe(120);
  });
});

describe("S11 results limit clamping", () => {
  it.each([
    [undefined, 20],
    ["", 20],
    ["abc", 20],
    ["0", 1],
    ["-5", 1],
    ["101", 100],
    ["1000", 100],
    ["100", 100],
    ["20", 20],
    ["2.9", 2],
    ["1.1", 1]
  ])("clampResultsLimit(%s) returns %s", (raw, expected) => {
    expect(clampResultsLimit(raw)).toBe(expected);
  });

  it("applies the default and clamped limits over HTTP with newest results first", async () => {
    await seedResults(25);

    const defaultResponse = await request(app).get("/api/tournament/results");
    expect(defaultResponse.status).toBe(200);
    expect(Object.keys(defaultResponse.body).sort()).toEqual(["results", "tournamentEnabled"]);
    expect(defaultResponse.body.tournamentEnabled).toBe(config.tournamentEnabled);
    expect(resultNumbers(defaultResponse.body)).toEqual(
      Array.from({ length: 20 }, (_, index) => 25 - index)
    );

    const five = await request(app).get("/api/tournament/results?limit=5");
    expect(five.status).toBe(200);
    expect(resultNumbers(five.body)).toEqual([25, 24, 23, 22, 21]);

    const zero = await request(app).get("/api/tournament/results?limit=0");
    expect(zero.status).toBe(200);
    expect(resultNumbers(zero.body)).toEqual([25]);

    const negative = await request(app).get("/api/tournament/results?limit=-3");
    expect(negative.status).toBe(200);
    expect(resultNumbers(negative.body)).toEqual([25]);

    const nonNumeric = await request(app).get("/api/tournament/results?limit=abc");
    expect(nonNumeric.status).toBe(200);
    expect(resultNumbers(nonNumeric.body)).toEqual(
      Array.from({ length: 20 }, (_, index) => 25 - index)
    );

    const float = await request(app).get("/api/tournament/results?limit=2.9");
    expect(float.status).toBe(200);
    expect(resultNumbers(float.body)).toEqual([25, 24]);
  });

  it("caps the HTTP results limit at 100 with newest results first", async () => {
    await seedResults(105);
    const expected = Array.from({ length: 100 }, (_, index) => 105 - index);

    const overCap = await request(app).get("/api/tournament/results?limit=1000");
    expect(overCap.status).toBe(200);
    expect(Object.keys(overCap.body).sort()).toEqual(["results", "tournamentEnabled"]);
    expect(overCap.body.tournamentEnabled).toBe(config.tournamentEnabled);
    expect(resultNumbers(overCap.body)).toEqual(expected);

    const justOverCap = await request(app).get("/api/tournament/results?limit=101");
    expect(justOverCap.status).toBe(200);
    expect(resultNumbers(justOverCap.body)).toEqual(expected);

    const atCap = await request(app).get("/api/tournament/results?limit=100");
    expect(atCap.status).toBe(200);
    expect(resultNumbers(atCap.body)).toEqual(expected);
  });
});
