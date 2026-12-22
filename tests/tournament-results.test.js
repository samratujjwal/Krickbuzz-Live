import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../server/src/app.js";
import { config } from "../server/src/config.js";
import { connectDb, disconnectDb } from "../server/src/db.js";
import {
  requestSimulatorTick,
  setBallPublisher,
  setMatchPaused,
  simulateOneBallForMatch,
  startSimulator,
  stopSimulator
} from "../server/src/engine/simulator.js";
import { Ball, Counter, Match, MatchResult, Prediction } from "../server/src/models.js";
import {
  inningsScore,
  parseFirstInningsScore,
  recordMatchResult
} from "../server/src/services/tournament-results.js";
import { matchView } from "../server/src/views.js";

const app = createApp();
const originalMatchCount = config.matchCount;
const dot = { batRuns: 0, extraType: "none", extraRuns: 0, wicket: false };
const four = { batRuns: 4, extraType: "none", extraRuns: 0, wicket: false };
const wicketBall = { batRuns: 0, extraType: "none", extraRuns: 0, wicket: true };

const RESULT_KEYS = [
  "__v",
  "_id",
  "completedAt",
  "createdAt",
  "innings",
  "marginType",
  "marginValue",
  "matchId",
  "matchNumber",
  "resultText",
  "target",
  "teamCodes",
  "tied",
  "updatedAt",
  "winnerCode"
];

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

function inningsState(overrides = {}) {
  return {
    number: 2,
    battingTeamIndex: 1,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    strikerIndex: 0,
    nonStrikerIndex: 1,
    nextBatterIndex: 2,
    bowlerIndex: 10,
    thisOver: [],
    target: null,
    lastWicket: null,
    ...overrides
  };
}

function firstInningsEntry(overrides = {}) {
  return {
    teamCode: "MUM",
    teamName: "Mumbai Meteors",
    runs: 180,
    wickets: 6,
    legalBalls: 120,
    overs: "20.0",
    ...overrides
  };
}

function resultPayload(overrides = {}) {
  return {
    matchId: "demo",
    matchNumber: 7,
    teamCodes: ["MUM", "DEL"],
    innings: [
      firstInningsEntry(),
      {
        teamCode: "DEL",
        teamName: "Delhi Dynamos",
        runs: 150,
        wickets: 8,
        legalBalls: 120,
        overs: "20.0"
      }
    ],
    winnerCode: "MUM",
    tied: false,
    marginType: "runs",
    marginValue: 30,
    target: 181,
    resultText: "Mumbai Meteors won by 30 runs",
    completedAt: new Date("2026-12-20T10:00:00.000Z"),
    ...overrides
  };
}

async function plantChase({ first, chase, matchNumber = 1, legacyScore = null }) {
  const target = first.runs + 1;
  return Match.create({
    _id: "demo",
    teamCodes: ["MUM", "DEL"],
    matchNumber,
    status: "live",
    breakTicksLeft: 0,
    result: null,
    currentSeq: 0,
    innings: inningsState({ ...chase, target }),
    firstInningsScore: legacyScore === null
      ? `${first.teamCode} ${first.runs}/${first.wickets} (${first.overs} ov)`
      : legacyScore,
    firstInnings: legacyScore === null ? first : null,
    pendingResult: null
  });
}

async function plantPendingMatch(payload) {
  return Match.create({
    _id: "demo",
    teamCodes: ["MUM", "DEL"],
    matchNumber: payload.matchNumber + 1,
    status: "innings_break",
    breakTicksLeft: 2,
    result: payload.resultText,
    currentSeq: 0,
    innings: inningsState({ number: 1, battingTeamIndex: 0, target: null }),
    firstInningsScore: null,
    firstInnings: null,
    pendingResult: payload
  });
}

async function onlyResult() {
  const results = await MatchResult.find({}).lean();
  expect(results).toHaveLength(1);
  return results[0];
}

async function stopAndDrain() {
  stopSimulator();
  await requestSimulatorTick();
}

beforeAll(async () => {
  await connectDb(process.env.TEST_MONGODB_URI || "");
  await MatchResult.syncIndexes();
}, 180000);

beforeEach(async () => {
  await stopAndDrain();
  setBallPublisher(() => {});
  config.matchCount = 1;
  await Promise.all([
    Match.deleteMany({}),
    Ball.deleteMany({}),
    Counter.deleteMany({}),
    MatchResult.deleteMany({}),
    Prediction.deleteMany({})
  ]);
  await setMatchPaused("demo", false);
});

afterEach(async () => {
  await stopAndDrain();
  await setMatchPaused("demo", false);
  setBallPublisher(() => {});
  config.matchCount = originalMatchCount;
});

afterAll(async () => {
  await stopAndDrain();
  config.matchCount = originalMatchCount;
  await disconnectDb();
}, 60000);

describe("S10 match end writes one complete result", () => {
  it("records a win by runs with the complete result shape", async () => {
    await plantChase({
      first: firstInningsEntry(),
      chase: { runs: 150, wickets: 8, legalBalls: 119 }
    });
    const before = Date.now();
    const ball = await simulateOneBallForMatch("demo", dot);
    const after = Date.now();
    expect(ball).not.toBeNull();

    const result = await onlyResult();
    expect(Object.keys(result).sort()).toEqual(RESULT_KEYS);
    expect(result.matchId).toBe("demo");
    expect(result.matchNumber).toBe(1);
    expect(result.teamCodes).toEqual(["MUM", "DEL"]);
    expect(result.innings).toEqual([
      firstInningsEntry(),
      {
        teamCode: "DEL",
        teamName: "Delhi Dynamos",
        runs: 150,
        wickets: 8,
        legalBalls: 120,
        overs: "20.0"
      }
    ]);
    expect(result.winnerCode).toBe("MUM");
    expect(result.tied).toBe(false);
    expect(result.marginType).toBe("runs");
    expect(result.marginValue).toBe(30);
    expect(result.target).toBe(181);
    expect(result.resultText).toBe("Mumbai Meteors won by 30 runs");
    expect(result.completedAt).toBeInstanceOf(Date);
    expect(result.completedAt.getTime()).toBeGreaterThanOrEqual(before);
    expect(result.completedAt.getTime()).toBeLessThanOrEqual(after);
    expect(result.createdAt).toBeInstanceOf(Date);
    expect(result.updatedAt).toBeInstanceOf(Date);

    const match = await Match.findById("demo").lean();
    expect(match.matchNumber).toBe(2);
    expect(match.status).toBe("innings_break");
    expect(match.result).toBe("Mumbai Meteors won by 30 runs");
    expect(match.pendingResult).toBeNull();
    expect(match.firstInnings).toBeNull();
    expect(match.firstInningsScore).toBeNull();
  });

  it("records a win by wickets with wickets in hand as the margin", async () => {
    await plantChase({
      first: firstInningsEntry({ runs: 120, wickets: 8 }),
      chase: { runs: 118, wickets: 3, legalBalls: 90 }
    });
    await simulateOneBallForMatch("demo", four);

    const result = await onlyResult();
    expect(Object.keys(result).sort()).toEqual(RESULT_KEYS);
    expect(result.matchId).toBe("demo");
    expect(result.matchNumber).toBe(1);
    expect(result.teamCodes).toEqual(["MUM", "DEL"]);
    expect(result.innings).toEqual([
      firstInningsEntry({ runs: 120, wickets: 8 }),
      {
        teamCode: "DEL",
        teamName: "Delhi Dynamos",
        runs: 122,
        wickets: 3,
        legalBalls: 91,
        overs: "15.1"
      }
    ]);
    expect(result.winnerCode).toBe("DEL");
    expect(result.tied).toBe(false);
    expect(result.marginType).toBe("wickets");
    expect(result.marginValue).toBe(7);
    expect(result.target).toBe(121);
    expect(result.resultText).toBe("Delhi Dynamos won by 7 wickets");
    expect(result.completedAt).toBeInstanceOf(Date);

    const match = await Match.findById("demo").lean();
    expect(match.matchNumber).toBe(2);
    expect(match.pendingResult).toBeNull();
  });

  it("records a tie with null winner, tied true and tie margin", async () => {
    await plantChase({
      first: firstInningsEntry({ runs: 150, wickets: 7 }),
      chase: { runs: 150, wickets: 9, legalBalls: 119 }
    });
    await simulateOneBallForMatch("demo", dot);

    const result = await onlyResult();
    expect(Object.keys(result).sort()).toEqual(RESULT_KEYS);
    expect(result.innings).toEqual([
      firstInningsEntry({ runs: 150, wickets: 7 }),
      {
        teamCode: "DEL",
        teamName: "Delhi Dynamos",
        runs: 150,
        wickets: 9,
        legalBalls: 120,
        overs: "20.0"
      }
    ]);
    expect(result.winnerCode).toBeNull();
    expect(result.tied).toBe(true);
    expect(result.marginType).toBe("tie");
    expect(result.marginValue).toBe(0);
    expect(result.target).toBe(151);
    expect(result.resultText).toBe("Match tied");
    expect(result.completedAt).toBeInstanceOf(Date);

    const match = await Match.findById("demo").lean();
    expect(match.result).toBe("Match tied");
    expect(match.pendingResult).toBeNull();
  });
});

describe("S10 idempotent result recording", () => {
  it("re-recording the same match keeps one doc and preserves completedAt", async () => {
    const payload = resultPayload();
    const first = await recordMatchResult(payload);
    expect(first.completedAt.getTime()).toBe(payload.completedAt.getTime());

    const replay = await recordMatchResult({
      ...payload,
      completedAt: new Date("2026-12-21T10:00:00.000Z"),
      resultText: "Mumbai Meteors won by 99 runs",
      marginValue: 99
    });
    expect(replay._id.toString()).toBe(first._id.toString());
    expect(replay.completedAt.getTime()).toBe(payload.completedAt.getTime());
    expect(replay.resultText).toBe("Mumbai Meteors won by 30 runs");
    expect(replay.marginValue).toBe(30);

    const result = await onlyResult();
    expect(result.completedAt.getTime()).toBe(payload.completedAt.getTime());
    expect(result.resultText).toBe("Mumbai Meteors won by 30 runs");
  });

  it("concurrent recordMatchResult calls write exactly one doc", async () => {
    const payload = resultPayload({ matchNumber: 8 });
    const returned = await Promise.all(
      Array.from({ length: 8 }, () => recordMatchResult({ ...payload }))
    );
    const result = await onlyResult();
    expect(result.matchNumber).toBe(8);
    expect(result.completedAt.getTime()).toBe(payload.completedAt.getTime());
    for (const doc of returned) {
      expect(doc._id.toString()).toBe(result._id.toString());
      expect(doc.completedAt.getTime()).toBe(payload.completedAt.getTime());
    }
  });

  it("keeps a unique matchId plus matchNumber index with no TTL", async () => {
    expect(MatchResult.collection.collectionName).toBe("matchResults");
    const indexes = await MatchResult.collection.indexes();
    const unique = indexes.find(
      (index) => index.key.matchId === 1 && index.key.matchNumber === 1
    );
    expect(unique).toBeDefined();
    expect(unique.unique).toBe(true);
    for (const index of indexes) {
      expect(index.expireAfterSeconds).toBeUndefined();
    }
  });
});

describe("S10 pending result healing", () => {
  it("heals a planted pendingResult on the next simulator tick", async () => {
    const payload = resultPayload();
    await plantPendingMatch(payload);
    expect(await MatchResult.countDocuments({})).toBe(0);

    const ball = await simulateOneBallForMatch("demo", dot);
    expect(ball).toBeNull();

    const result = await onlyResult();
    expect(result.matchId).toBe("demo");
    expect(result.matchNumber).toBe(7);
    expect(result.winnerCode).toBe("MUM");
    expect(result.marginType).toBe("runs");
    expect(result.marginValue).toBe(30);
    expect(result.resultText).toBe(payload.resultText);
    expect(result.completedAt.getTime()).toBe(payload.completedAt.getTime());
    expect(result.innings).toEqual(payload.innings);

    const match = await Match.findById("demo").lean();
    expect(match.pendingResult).toBeNull();
    expect(match.breakTicksLeft).toBe(1);
  });

  it("heals a planted pendingResult on startSimulator", async () => {
    const payload = resultPayload({ matchNumber: 9 });
    await plantPendingMatch(payload);
    expect(await MatchResult.countDocuments({})).toBe(0);

    await startSimulator(60000);
    await stopAndDrain();

    const result = await onlyResult();
    expect(result.matchId).toBe("demo");
    expect(result.matchNumber).toBe(9);
    expect(result.resultText).toBe(payload.resultText);
    expect(result.completedAt.getTime()).toBe(payload.completedAt.getTime());

    const match = await Match.findById("demo").lean();
    expect(match.pendingResult).toBeNull();
  });
});

describe("S10 legacy first innings score", () => {
  it("parses the legacy string when no structured firstInnings is stored", async () => {
    const teams = [
      { code: "MUM", name: "Mumbai Meteors" },
      { code: "DEL", name: "Delhi Dynamos" }
    ];
    expect(parseFirstInningsScore("MUM 167/5 (19.3 ov)", teams)).toEqual({
      teamCode: "MUM",
      teamName: "Mumbai Meteors",
      runs: 167,
      wickets: 5,
      legalBalls: 117,
      overs: "19.3"
    });
    expect(parseFirstInningsScore("XXX 167/5 (19.3 ov)", teams)).toBeNull();
    expect(parseFirstInningsScore("not a score", teams)).toBeNull();
    expect(parseFirstInningsScore(null, teams)).toBeNull();
    expect(inningsScore(teams[1], { runs: 42, wickets: 2, legalBalls: 25 })).toEqual({
      teamCode: "DEL",
      teamName: "Delhi Dynamos",
      runs: 42,
      wickets: 2,
      legalBalls: 25,
      overs: "4.1"
    });

    await plantChase({
      first: firstInningsEntry({ runs: 167, wickets: 5, legalBalls: 117, overs: "19.3" }),
      chase: { runs: 140, wickets: 9, legalBalls: 100 },
      legacyScore: "MUM 167/5 (19.3 ov)"
    });
    const planted = await Match.findById("demo").lean();
    expect(planted.firstInnings).toBeNull();
    expect(planted.firstInningsScore).toBe("MUM 167/5 (19.3 ov)");

    await simulateOneBallForMatch("demo", wicketBall);

    const result = await onlyResult();
    expect(result.innings).toEqual([
      {
        teamCode: "MUM",
        teamName: "Mumbai Meteors",
        runs: 167,
        wickets: 5,
        legalBalls: 117,
        overs: "19.3"
      },
      {
        teamCode: "DEL",
        teamName: "Delhi Dynamos",
        runs: 140,
        wickets: 10,
        legalBalls: 101,
        overs: "16.5"
      }
    ]);
    expect(result.winnerCode).toBe("MUM");
    expect(result.tied).toBe(false);
    expect(result.marginType).toBe("runs");
    expect(result.marginValue).toBe(27);
    expect(result.target).toBe(168);
    expect(result.resultText).toBe("Mumbai Meteors won by 27 runs");
  });
});

describe("S10 result archive durability and shape safety", () => {
  it("survives ball pruning after the match ends", async () => {
    await plantChase({
      first: firstInningsEntry(),
      chase: { runs: 150, wickets: 8, legalBalls: 119 }
    });
    await simulateOneBallForMatch("demo", dot);
    const beforePrune = await onlyResult();
    expect(await Ball.countDocuments({ matchId: "demo" })).toBeGreaterThan(0);

    await Ball.deleteMany({ matchId: "demo" });
    expect(await Ball.countDocuments({ matchId: "demo" })).toBe(0);

    const result = await onlyResult();
    expect(result._id.toString()).toBe(beforePrune._id.toString());
    expect(result.matchNumber).toBe(1);
    expect(result.winnerCode).toBe("MUM");
    expect(result.marginValue).toBe(30);
    expect(result.innings).toEqual(beforePrune.innings);
    expect(result.completedAt.getTime()).toBe(beforePrune.completedAt.getTime());
  });

  it("keeps matchView and match API shapes free of internal result fields", async () => {
    const payload = resultPayload();
    const planted = await Match.create({
      _id: "demo",
      teamCodes: ["MUM", "DEL"],
      matchNumber: 8,
      status: "innings_break",
      breakTicksLeft: 2,
      result: payload.resultText,
      currentSeq: 3,
      innings: inningsState({ number: 1, battingTeamIndex: 0, target: null }),
      firstInningsScore: "MUM 180/6 (20.0 ov)",
      firstInnings: firstInningsEntry(),
      pendingResult: payload
    });
    expect(planted.firstInnings.teamCode).toBe("MUM");
    expect(planted.pendingResult.matchNumber).toBe(7);

    const view = matchView(planted);
    expect(Object.keys(view).sort()).toEqual(MATCH_VIEW_KEYS);
    expect(view).not.toHaveProperty("firstInnings");
    expect(view).not.toHaveProperty("pendingResult");
    expect(Object.keys(view.score).sort()).toEqual([
      "ballsLeft",
      "crr",
      "legalBalls",
      "overs",
      "projected",
      "runs",
      "runsNeeded",
      "target",
      "wickets"
    ]);
    expect(JSON.stringify(view)).not.toContain("pendingResult");

    const single = await request(app).get("/api/matches/demo");
    expect(single.status).toBe(200);
    expect(Object.keys(single.body)).toEqual(["match"]);
    expect(Object.keys(single.body.match).sort()).toEqual(MATCH_VIEW_KEYS);
    expect(single.body.match).not.toHaveProperty("firstInnings");
    expect(single.body.match).not.toHaveProperty("pendingResult");
    expect(JSON.stringify(single.body)).not.toContain("pendingResult");

    const list = await request(app).get("/api/matches");
    expect(list.status).toBe(200);
    expect(Object.keys(list.body)).toEqual(["matches"]);
    expect(list.body.matches).toHaveLength(1);
    expect(Object.keys(list.body.matches[0]).sort()).toEqual(
      [...MATCH_VIEW_KEYS, "paused"].sort()
    );
    expect(list.body.matches[0]).not.toHaveProperty("firstInnings");
    expect(list.body.matches[0]).not.toHaveProperty("pendingResult");
    expect(JSON.stringify(list.body)).not.toContain("pendingResult");
  });
});

describe("S10 fast-forward full match", () => {
  it("produces the correct result row from a full simulated match", async () => {
    const firstInningsPattern = [4, 0, 1, 2, 0, 1];
    const chasePattern = [6, 4];
    let ballsBowled = 0;
    let guard = 0;
    while ((await MatchResult.countDocuments({})) === 0 && guard < 600) {
      guard += 1;
      const batRuns = ballsBowled < 120
        ? firstInningsPattern[ballsBowled % firstInningsPattern.length]
        : chasePattern[(ballsBowled - 120) % chasePattern.length];
      const ball = await simulateOneBallForMatch("demo", {
        batRuns,
        extraType: "none",
        extraRuns: 0,
        wicket: false
      });
      if (ball) ballsBowled += 1;
    }
    expect(guard).toBeLessThan(600);
    expect(ballsBowled).toBe(153);

    const result = await onlyResult();
    expect(Object.keys(result).sort()).toEqual(RESULT_KEYS);
    expect(result.matchId).toBe("demo");
    expect(result.matchNumber).toBe(1);
    expect(result.teamCodes).toEqual(["MUM", "DEL"]);
    expect(result.innings).toEqual([
      {
        teamCode: "MUM",
        teamName: "Mumbai Meteors",
        runs: 160,
        wickets: 0,
        legalBalls: 120,
        overs: "20.0"
      },
      {
        teamCode: "DEL",
        teamName: "Delhi Dynamos",
        runs: 166,
        wickets: 0,
        legalBalls: 33,
        overs: "5.3"
      }
    ]);
    expect(result.winnerCode).toBe("DEL");
    expect(result.tied).toBe(false);
    expect(result.marginType).toBe("wickets");
    expect(result.marginValue).toBe(10);
    expect(result.target).toBe(161);
    expect(result.resultText).toBe("Delhi Dynamos won by 10 wickets");
    expect(result.completedAt).toBeInstanceOf(Date);

    const balls = await Ball.find({ matchId: "demo" }).sort({ seq: 1 }).lean();
    expect(balls).toHaveLength(153);
    const firstInningsBalls = balls.filter((ball) => ball.innings === 1);
    const chaseBalls = balls.filter((ball) => ball.innings === 2);
    expect(firstInningsBalls).toHaveLength(120);
    expect(chaseBalls).toHaveLength(33);
    expect(firstInningsBalls.at(-1).scoreAfter).toEqual({
      runs: 160,
      wickets: 0,
      legalBalls: 120
    });
    expect(chaseBalls.at(-1).scoreAfter).toEqual({
      runs: 166,
      wickets: 0,
      legalBalls: 33
    });

    const match = await Match.findById("demo").lean();
    expect(match.matchNumber).toBe(2);
    expect(match.result).toBe(result.resultText);
    expect(match.pendingResult).toBeNull();

    for (let tick = 0; tick < 6; tick += 1) {
      await simulateOneBallForMatch("demo", dot);
    }
    expect(await MatchResult.countDocuments({})).toBe(1);
  }, 180000);
});
