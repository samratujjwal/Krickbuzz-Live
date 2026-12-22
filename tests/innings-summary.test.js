import http from "node:http";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import WebSocket from "ws";
import { attachHub } from "../server/src/realtime/hub.js";
import { createApp } from "../server/src/app.js";
import { config } from "../server/src/config.js";
import { connectDb, disconnectDb } from "../server/src/db.js";
import {
  requestSimulatorTick,
  setBallPublisher,
  setMatchPaused,
  simulateOneBallForMatch,
  stopSimulator
} from "../server/src/engine/simulator.js";
import { AiQuota, Ball, Counter, InningsSummary, Match, MatchResult, Prediction } from "../server/src/models.js";
import {
  TURNING_POINT_WICKET_RUNS,
  buildInningsSummaryPayload,
  computeBestBowler,
  computeInningsSummaryFacts,
  computeTopScorer,
  computeTurningPointOver,
  enrichInningsSummaryPayload,
  flushPendingInningsSummaries,
  flushPendingInningsSummariesForMatch,
  recordInningsSummary,
  spelledNumberValues,
  validateSummaryHighlight
} from "../server/src/services/innings-summary.js";
import { numbersIn, validateNumbers } from "../server/src/ai/gateway.js";
import { matchView } from "../server/src/views.js";

const app = createApp();
const originalMatchCount = config.matchCount;
const originalFetch = globalThis.fetch;
const dot = { batRuns: 0, extraType: "none", extraRuns: 0, wicket: false };
const four = { batRuns: 4, extraType: "none", extraRuns: 0, wicket: false };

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

function seededBall(seq, over, batter, bowler, batRuns, opts = {}) {
  return {
    seq,
    over,
    ballInOver: opts.ballInOver || 1,
    batter,
    bowler,
    batRuns,
    runs: opts.runs ?? batRuns,
    extraType: opts.extraType || "none",
    extraRuns: opts.extraRuns || 0,
    legal: opts.legal ?? true,
    wicket: Boolean(opts.wicket)
  };
}

function seededBalls() {
  const aarav = "Aarav Shah";
  const rohan = "Rohan Verma";
  const ishaan = "Ishaan Rao";
  const dev = "Dev Patel";
  const nikhil = "Nikhil Menon";
  const veer = "Veer Saxena";
  const rudra = "Rudra Pratap";
  return [
    seededBall(1, 1, aarav, veer, 4),
    seededBall(2, 1, aarav, veer, 6),
    seededBall(3, 1, aarav, veer, 0, { runs: 1, extraType: "wide", extraRuns: 1, legal: false }),
    seededBall(4, 1, aarav, veer, 2),
    seededBall(5, 1, aarav, veer, 4),
    seededBall(6, 1, aarav, veer, 1),
    seededBall(7, 1, rohan, veer, 0),
    seededBall(8, 2, rohan, rudra, 6),
    seededBall(9, 2, rohan, rudra, 4),
    seededBall(10, 2, rohan, rudra, 0, { wicket: true }),
    seededBall(11, 2, ishaan, rudra, 4),
    seededBall(12, 2, ishaan, rudra, 1),
    seededBall(13, 2, dev, rudra, 2),
    seededBall(14, 3, dev, veer, 6),
    seededBall(15, 3, dev, veer, 4),
    seededBall(16, 3, dev, veer, 1),
    seededBall(17, 3, ishaan, veer, 2),
    seededBall(18, 3, ishaan, veer, 0, { wicket: true }),
    seededBall(19, 3, nikhil, veer, 1)
  ];
}

function seededPayload(overrides = {}) {
  return buildInningsSummaryPayload({
    matchId: "demo",
    matchNumber: 1,
    innings: 1,
    teamCode: "MUM",
    score: { runs: 49, wickets: 2, legalBalls: 18, overs: "3.0" },
    balls: seededBalls(),
    ...overrides
  });
}

async function setSeqCounter(value) {
  await Counter.findOneAndUpdate(
    { _id: "seq:demo" },
    { $set: { value } },
    { upsert: true }
  );
}

async function insertSeededBalls(matchNumber = 1, innings = 1) {
  const balls = seededBalls();
  await Ball.insertMany(
    balls.map((ball, index) => ({
      ...ball,
      matchId: "demo",
      matchNumber,
      innings,
      ballInOver: (index % 6) + 1,
      commentary: "Seeded ball."
    }))
  );
  await setSeqCounter(Math.max(...balls.map((ball) => ball.seq)));
}

function inningsState(overrides = {}) {
  return {
    number: 1,
    battingTeamIndex: 0,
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

async function plantMatch(overrides = {}) {
  return Match.create({
    _id: "demo",
    teamCodes: ["MUM", "DEL"],
    matchNumber: 1,
    status: "live",
    breakTicksLeft: 0,
    result: null,
    currentSeq: 0,
    innings: inningsState(),
    firstInningsScore: null,
    firstInnings: null,
    pendingResult: null,
    pendingSummaries: [],
    ...overrides
  });
}

function collectFactNumbers(value, collected = []) {
  if (typeof value === "number" && Number.isFinite(value)) {
    collected.push(value);
  } else if (typeof value === "string") {
    const overs = value.match(/^(\d+)\.(\d)$/);
    if (overs) collected.push(Number(overs[1]), Number(overs[2]));
  } else if (Array.isArray(value)) {
    value.forEach((entry) => collectFactNumbers(entry, collected));
  } else if (value && typeof value === "object") {
    Object.values(value).forEach((entry) => collectFactNumbers(entry, collected));
  }
  return collected;
}

function stubLlm(content, delayMs = 0) {
  config.ai.groqKey = "test-groq-key";
  config.ai.geminiKey = "";
  const fetchMock = vi.fn(async () => {
    if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
    return {
      ok: true,
      json: async () => ({ choices: [{ message: { content } }] })
    };
  });
  globalThis.fetch = fetchMock;
  return fetchMock;
}

function resetAi() {
  config.ai.groqKey = "";
  config.ai.geminiKey = "";
  globalThis.fetch = originalFetch;
}

async function stopAndDrain() {
  stopSimulator();
  await requestSimulatorTick();
}

beforeAll(async () => {
  resetAi();
  await connectDb(process.env.TEST_MONGODB_URI || "");
  await InningsSummary.syncIndexes();
  await MatchResult.syncIndexes();
}, 180000);

beforeEach(async () => {
  await stopAndDrain();
  setBallPublisher(() => {});
  config.matchCount = 1;
  resetAi();
  await Promise.all([
    Match.deleteMany({}),
    Ball.deleteMany({}),
    Counter.deleteMany({}),
    MatchResult.deleteMany({}),
    InningsSummary.deleteMany({}),
    Prediction.deleteMany({}),
    AiQuota.deleteMany({})
  ]);
  await setMatchPaused("demo", false);
});

afterEach(async () => {
  vi.restoreAllMocks();
  resetAi();
  await stopAndDrain();
  await setMatchPaused("demo", false);
  setBallPublisher(() => {});
  config.matchCount = originalMatchCount;
});

afterAll(async () => {
  await stopAndDrain();
  config.matchCount = originalMatchCount;
  resetAi();
  await disconnectDb();
}, 60000);

describe("A1 innings summary model contract", () => {
  it("uses the inningsSummaries collection with a unique match key and no TTL", async () => {
    expect(InningsSummary.collection.collectionName).toBe("inningsSummaries");
    const indexes = await InningsSummary.collection.indexes();
    const unique = indexes.find(
      (index) => index.key.matchId === 1 && index.key.matchNumber === 1 && index.key.innings === 1
    );
    expect(unique).toBeDefined();
    expect(unique.unique).toBe(true);
    expect(Object.keys(unique.key).sort()).toEqual(["innings", "matchId", "matchNumber"]);
    for (const index of indexes) {
      expect(index.expireAfterSeconds).toBeUndefined();
    }
  });

  it("locks source, kind and innings enums and the 280 character text cap", () => {
    expect(InningsSummary.schema.path("source").enumValues).toEqual(["template", "llm"]);
    expect(InningsSummary.schema.path("innings").options.enum).toEqual([1, 2]);
    const highlightSchema = InningsSummary.schema.path("highlights").schema;
    expect(highlightSchema.path("kind").enumValues).toEqual([
      "top_scorer",
      "best_bowler",
      "turning_point"
    ]);
    expect(highlightSchema.path("text").options.maxlength).toBe(280);
  });

  it("requires exactly three highlights", async () => {
    const payload = seededPayload();
    await expect(new InningsSummary(payload).validate()).resolves.toBeUndefined();
    const two = { ...payload, highlights: payload.highlights.slice(0, 2) };
    await expect(new InningsSummary(two).validate()).rejects.toThrow(/exactly three/);
    const fourHighlights = {
      ...payload,
      highlights: [...payload.highlights, payload.highlights[0]]
    };
    await expect(new InningsSummary(fourHighlights).validate()).rejects.toThrow(/exactly three/);
    const none = { ...payload, highlights: [] };
    await expect(new InningsSummary(none).validate()).rejects.toThrow(/exactly three/);
  });

  it("rejects invalid source, invalid kind and overlong highlight text", async () => {
    const payload = seededPayload();
    await expect(
      new InningsSummary({ ...payload, source: "ai" }).validate()
    ).rejects.toThrow();
    const badKind = {
      ...payload,
      highlights: payload.highlights.map((highlight, index) =>
        index === 0 ? { ...highlight, kind: "best_fielder" } : highlight
      )
    };
    await expect(new InningsSummary(badKind).validate()).rejects.toThrow();
    const longText = {
      ...payload,
      highlights: payload.highlights.map((highlight, index) =>
        index === 0 ? { ...highlight, text: "x".repeat(281) } : highlight
      )
    };
    await expect(new InningsSummary(longText).validate()).rejects.toThrow();
  });

  it("re-recording the same innings is idempotent and never overwrites", async () => {
    const payload = seededPayload();
    const first = await recordInningsSummary(payload);
    expect(first.source).toBe("template");
    expect(first.score).toEqual({ runs: 49, wickets: 2, legalBalls: 18, overs: "3.0" });

    const replay = await recordInningsSummary({
      ...payload,
      source: "llm",
      score: { runs: 999, wickets: 9, legalBalls: 120, overs: "20.0" },
      highlights: payload.highlights.map((highlight) => ({
        ...highlight,
        text: "Rewritten highlight that must not land."
      }))
    });
    expect(replay._id.toString()).toBe(first._id.toString());
    expect(replay.source).toBe("template");
    expect(replay.score).toEqual({ runs: 49, wickets: 2, legalBalls: 18, overs: "3.0" });
    expect(replay.highlights.map((highlight) => highlight.text)).toEqual(
      payload.highlights.map((highlight) => highlight.text)
    );
    expect(await InningsSummary.countDocuments({})).toBe(1);
  });

  it("concurrent record calls write exactly one doc", async () => {
    const payload = seededPayload({ matchNumber: 3 });
    const returned = await Promise.all(
      Array.from({ length: 8 }, () => recordInningsSummary({ ...payload }))
    );
    expect(await InningsSummary.countDocuments({})).toBe(1);
    const stored = await InningsSummary.findOne({ matchNumber: 3 }).lean();
    for (const doc of returned) {
      expect(doc._id.toString()).toBe(stored._id.toString());
      expect(doc.highlights).toHaveLength(3);
    }
  });
});

describe("A2 deterministic summary facts", () => {
  it("computes exact top scorer, best bowler and turning point from seeded balls", () => {
    expect(TURNING_POINT_WICKET_RUNS).toBe(10);
    const balls = seededBalls();
    expect(balls.reduce((sum, ball) => sum + ball.runs, 0)).toBe(49);
    expect(balls.filter((ball) => ball.wicket)).toHaveLength(2);
    expect(balls.filter((ball) => ball.legal)).toHaveLength(18);

    expect(computeTopScorer(balls)).toEqual({
      name: "Aarav Shah",
      runs: 17,
      balls: 5,
      fours: 2,
      sixes: 1
    });
    expect(computeBestBowler(balls)).toEqual({
      name: "Veer Saxena",
      wickets: 1,
      runsConceded: 32,
      legalBalls: 12,
      overs: "2.0"
    });
    expect(computeTurningPointOver(balls)).toEqual({
      over: 2,
      runs: 17,
      wickets: 1,
      bowler: "Rudra Pratap"
    });
    expect(computeInningsSummaryFacts(balls)).toEqual({
      topScorer: computeTopScorer(balls),
      bestBowler: computeBestBowler(balls),
      turningPointOver: computeTurningPointOver(balls)
    });
  });

  it("excludes wides from balls faced but counts no-balls as faced", () => {
    const balls = [
      seededBall(1, 1, "Wide Batter", "Bowler One", 0, {
        runs: 1,
        extraType: "wide",
        extraRuns: 1,
        legal: false
      }),
      seededBall(2, 1, "Wide Batter", "Bowler One", 0, {
        runs: 1,
        extraType: "wide",
        extraRuns: 1,
        legal: false
      }),
      seededBall(3, 1, "Wide Batter", "Bowler One", 4),
      seededBall(4, 1, "No Ball Batter", "Bowler One", 2, {
        runs: 3,
        extraType: "noball",
        extraRuns: 1,
        legal: false
      })
    ];
    expect(computeTopScorer(balls)).toEqual({
      name: "Wide Batter",
      runs: 4,
      balls: 1,
      fours: 1,
      sixes: 0
    });
    const noBallOnly = balls.slice(3);
    expect(computeTopScorer(noBallOnly).balls).toBe(1);
  });

  it("breaks top scorer ties by fewer balls faced, then earlier appearance", () => {
    const fewerBalls = [
      seededBall(1, 1, "Slow Scorer", "Bowler One", 4),
      seededBall(2, 1, "Slow Scorer", "Bowler One", 3),
      seededBall(3, 1, "Slow Scorer", "Bowler One", 3),
      seededBall(4, 1, "Fast Scorer", "Bowler One", 6),
      seededBall(5, 1, "Fast Scorer", "Bowler One", 4)
    ];
    expect(computeTopScorer(fewerBalls)).toEqual({
      name: "Fast Scorer",
      runs: 10,
      balls: 2,
      fours: 1,
      sixes: 1
    });

    const equalBalls = [
      seededBall(1, 1, "First Scorer", "Bowler One", 6),
      seededBall(2, 1, "First Scorer", "Bowler One", 4),
      seededBall(3, 1, "Second Scorer", "Bowler One", 6),
      seededBall(4, 1, "Second Scorer", "Bowler One", 4)
    ];
    expect(computeTopScorer(equalBalls).name).toBe("First Scorer");
  });

  it("ranks best bowler by wickets first, then economy, then runs conceded", () => {
    const wicketsFirst = [
      seededBall(1, 1, "Batter One", "Expensive Bowler", 6),
      seededBall(2, 1, "Batter One", "Expensive Bowler", 6),
      seededBall(3, 1, "Batter Two", "Expensive Bowler", 0, { wicket: true }),
      seededBall(4, 1, "Batter Three", "Expensive Bowler", 0, { wicket: true }),
      seededBall(5, 1, "Batter Four", "Cheap Bowler", 0, { wicket: true }),
      seededBall(6, 1, "Batter Five", "Cheap Bowler", 0)
    ];
    expect(computeBestBowler(wicketsFirst)).toEqual({
      name: "Expensive Bowler",
      wickets: 2,
      runsConceded: 12,
      legalBalls: 4,
      overs: "0.4"
    });

    const equalEconomy = [
      seededBall(1, 1, "Batter One", "Long Bowler", 4),
      seededBall(2, 1, "Batter One", "Long Bowler", 4),
      seededBall(3, 1, "Batter One", "Long Bowler", 4),
      seededBall(4, 1, "Batter One", "Long Bowler", 4),
      seededBall(5, 1, "Batter One", "Long Bowler", 4),
      seededBall(6, 1, "Batter Two", "Long Bowler", 0, { wicket: true }),
      seededBall(7, 2, "Batter Three", "Short Bowler", 4),
      seededBall(8, 2, "Batter Three", "Short Bowler", 6),
      seededBall(9, 2, "Batter Four", "Short Bowler", 0, { wicket: true })
    ];
    const best = computeBestBowler(equalEconomy);
    expect(best.name).toBe("Short Bowler");
    expect(best.wickets).toBe(1);
    expect(best.runsConceded).toBe(10);
    expect(best.legalBalls).toBe(3);
  });

  it("breaks turning point ties by wickets, then earlier over", () => {
    const impactTie = [
      seededBall(1, 1, "Batter One", "Bowler One", 6),
      seededBall(2, 1, "Batter One", "Bowler One", 6),
      seededBall(3, 1, "Batter One", "Bowler One", 4),
      seededBall(4, 1, "Batter One", "Bowler One", 4),
      seededBall(5, 2, "Batter One", "Bowler Two", 6),
      seededBall(6, 2, "Batter One", "Bowler Two", 4),
      seededBall(7, 2, "Batter Two", "Bowler Two", 0, { wicket: true })
    ];
    expect(computeTurningPointOver(impactTie)).toEqual({
      over: 2,
      runs: 10,
      wickets: 1,
      bowler: "Bowler Two"
    });

    const exactTie = [
      seededBall(1, 1, "Batter One", "Bowler One", 6),
      seededBall(2, 1, "Batter One", "Bowler One", 4),
      seededBall(3, 1, "Batter One", "Bowler One", 4),
      seededBall(4, 1, "Batter One", "Bowler One", 1),
      seededBall(5, 1, "Batter Two", "Bowler One", 0, { wicket: true }),
      seededBall(6, 2, "Batter Three", "Bowler Two", 6),
      seededBall(7, 2, "Batter Three", "Bowler Two", 4),
      seededBall(8, 2, "Batter Three", "Bowler Two", 4),
      seededBall(9, 2, "Batter Three", "Bowler Two", 1),
      seededBall(10, 2, "Batter Four", "Bowler Two", 0, { wicket: true })
    ];
    const turning = computeTurningPointOver(exactTie);
    expect(turning.over).toBe(1);
    expect(turning.runs).toBe(15);
    expect(turning.wickets).toBe(1);
  });

  it("builds exact template highlights containing only fact numbers", () => {
    const payload = seededPayload();
    expect(payload.source).toBe("template");
    expect(payload.teamCode).toBe("MUM");
    expect(payload.score).toEqual({ runs: 49, wickets: 2, legalBalls: 18, overs: "3.0" });
    expect(payload.highlights.map((highlight) => highlight.kind)).toEqual([
      "top_scorer",
      "best_bowler",
      "turning_point"
    ]);
    expect(payload.highlights.map((highlight) => highlight.text)).toEqual([
      "Aarav Shah top-scored with 17 off 5 balls (2 fours, 1 six) for MUM.",
      "Veer Saxena was the pick of the bowlers with 1 wicket for 32 runs in 2.0 overs.",
      "Over 2 swung the innings: 17 runs and 1 wicket with Rudra Pratap bowling."
    ]);
    for (const highlight of payload.highlights) {
      expect(highlight.text.length).toBeLessThanOrEqual(280);
      expect(highlight.text).not.toContain("\n");
      expect(numbersIn(highlight.text).length).toBeGreaterThan(0);
      expect(validateNumbers(highlight.text, collectFactNumbers(highlight.facts))).toBe(true);
    }
    expect(payload.highlights[2].facts.turningPointOver.impact).toBe(27);
  });
});

describe("A2 LLM enrichment guardrail", () => {
  it("stays template and never calls the provider without a key", async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error("fetch must not be called keyless");
    });
    globalThis.fetch = fetchMock;
    const payload = seededPayload();
    const enriched = await enrichInningsSummaryPayload(payload);
    expect(enriched.source).toBe("template");
    expect(enriched.highlights.map((highlight) => highlight.text)).toEqual(
      payload.highlights.map((highlight) => highlight.text)
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("accepts three valid LLM lines and marks the source llm", async () => {
    const lines = [
      "Aarav Shah led MUM with 17 from 5 balls, hitting 2 fours and 1 six.",
      "Veer Saxena took 1 wicket for 32 runs across 2.0 overs.",
      "Over 2 turned it: 17 runs and 1 wicket, impact 27."
    ];
    const fetchMock = stubLlm(JSON.stringify(lines));
    const enriched = await enrichInningsSummaryPayload(seededPayload());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(enriched.source).toBe("llm");
    expect(enriched.highlights.map((highlight) => highlight.text)).toEqual(lines);
    expect(enriched.highlights.map((highlight) => highlight.kind)).toEqual([
      "top_scorer",
      "best_bowler",
      "turning_point"
    ]);
    expect(enriched.topScorer).toEqual({
      name: "Aarav Shah",
      runs: 17,
      balls: 5,
      fours: 2,
      sixes: 1
    });
  });

  it("rejects the whole summary to template when one LLM line invents a number", async () => {
    const lines = [
      "Aarav Shah smashed 99 from 5 balls for MUM.",
      "Veer Saxena took 1 wicket for 32 runs across 2.0 overs.",
      "Over 2 turned it: 17 runs and 1 wicket, impact 27."
    ];
    stubLlm(JSON.stringify(lines));
    const payload = seededPayload();
    const enriched = await enrichInningsSummaryPayload(payload);
    expect(enriched.source).toBe("template");
    expect(enriched.highlights.map((highlight) => highlight.text)).toEqual(
      payload.highlights.map((highlight) => highlight.text)
    );
  });

  it("falls back to template on malformed JSON and on a wrong line count", async () => {
    const payload = seededPayload();
    stubLlm("Here are your highlights, hope this helps!");
    const malformed = await enrichInningsSummaryPayload(payload);
    expect(malformed.source).toBe("template");
    expect(malformed.highlights.map((highlight) => highlight.text)).toEqual(
      payload.highlights.map((highlight) => highlight.text)
    );

    stubLlm(JSON.stringify(["Aarav Shah led MUM with 17 from 5 balls."]));
    const short = await enrichInningsSummaryPayload(payload);
    expect(short.source).toBe("template");
    expect(short.highlights.map((highlight) => highlight.text)).toEqual(
      payload.highlights.map((highlight) => highlight.text)
    );
  });
});

describe("A2 innings end hook", () => {
  it("produces a template summary at the end of innings one and clears pending", async () => {
    await insertSeededBalls(1, 1);
    await plantMatch({
      innings: inningsState({ runs: 49, wickets: 2, legalBalls: 119 })
    });

    const ball = await simulateOneBallForMatch("demo", dot);
    expect(ball).not.toBeNull();
    await flushPendingInningsSummariesForMatch("demo");

    const summaries = await InningsSummary.find({}).lean();
    expect(summaries).toHaveLength(1);
    const summary = summaries[0];
    expect(summary.matchId).toBe("demo");
    expect(summary.matchNumber).toBe(1);
    expect(summary.innings).toBe(1);
    expect(summary.teamCode).toBe("MUM");
    expect(summary.score).toEqual({ runs: 49, wickets: 2, legalBalls: 120, overs: "20.0" });
    expect(summary.source).toBe("template");
    expect(summary.topScorer).toEqual({
      name: "Aarav Shah",
      runs: 17,
      balls: 6,
      fours: 2,
      sixes: 1
    });
    expect(summary.bestBowler).toEqual({
      name: "Veer Saxena",
      wickets: 1,
      runsConceded: 32,
      legalBalls: 13,
      overs: "2.1"
    });
    expect(summary.turningPointOver).toEqual({
      over: 2,
      runs: 17,
      wickets: 1,
      bowler: "Rudra Pratap"
    });
    expect(summary.highlights.map((highlight) => highlight.kind)).toEqual([
      "top_scorer",
      "best_bowler",
      "turning_point"
    ]);

    const match = await Match.findById("demo").lean();
    expect(match.status).toBe("innings_break");
    expect(match.innings.number).toBe(2);
    expect(match.pendingSummaries).toEqual([]);
  });

  it("produces a summary at the end of innings two when the target is reached", async () => {
    const kabir = "Kabir Singh";
    const arjun = "Arjun Malhotra";
    const yash = "Yash Thakur";
    const chaseBalls = [
      seededBall(1, 1, kabir, yash, 6),
      seededBall(2, 1, kabir, yash, 4),
      seededBall(3, 1, kabir, yash, 4),
      seededBall(4, 1, kabir, yash, 2),
      seededBall(5, 1, kabir, yash, 1),
      seededBall(6, 1, arjun, yash, 6),
      seededBall(7, 2, arjun, yash, 4)
    ];
    await Ball.insertMany(
      chaseBalls.map((ball, index) => ({
        ...ball,
        matchId: "demo",
        matchNumber: 1,
        innings: 2,
        ballInOver: (index % 6) + 1,
        commentary: "Seeded ball."
      }))
    );
    await setSeqCounter(7);
    await plantMatch({
      innings: inningsState({
        number: 2,
        battingTeamIndex: 1,
        runs: 27,
        wickets: 0,
        legalBalls: 7,
        target: 31
      }),
      firstInningsScore: "MUM 30/2 (3.0 ov)",
      firstInnings: {
        teamCode: "MUM",
        teamName: "Mumbai Meteors",
        runs: 30,
        wickets: 2,
        legalBalls: 18,
        overs: "3.0"
      }
    });

    const ball = await simulateOneBallForMatch("demo", four);
    expect(ball).not.toBeNull();
    await flushPendingInningsSummariesForMatch("demo");

    const summary = await InningsSummary.findOne({ matchNumber: 1, innings: 2 }).lean();
    expect(summary).not.toBeNull();
    expect(summary.teamCode).toBe("DEL");
    expect(summary.score).toEqual({ runs: 31, wickets: 0, legalBalls: 8, overs: "1.2" });
    expect(summary.source).toBe("template");
    expect(summary.topScorer).toEqual({
      name: "Kabir Singh",
      runs: 21,
      balls: 6,
      fours: 3,
      sixes: 1
    });
    expect(summary.bestBowler).toEqual({
      name: "Yash Thakur",
      wickets: 0,
      runsConceded: 31,
      legalBalls: 8,
      overs: "1.2"
    });
    expect(summary.turningPointOver).toEqual({
      over: 1,
      runs: 23,
      wickets: 0,
      bowler: "Yash Thakur"
    });
    expect(summary.highlights).toHaveLength(3);

    const match = await Match.findById("demo").lean();
    expect(match.matchNumber).toBe(2);
    expect(match.pendingSummaries).toEqual([]);
    expect(match.pendingResult).toBeNull();
    expect(await MatchResult.countDocuments({})).toBe(1);
  });

  it("never blocks the innings ending tick on a slow LLM", async () => {
    const lines = [
      "Aarav Shah led MUM with 17 from 6 balls, hitting 2 fours and 1 six.",
      "Veer Saxena took 1 wicket for 32 runs in 2.1 overs.",
      "Over 2 turned it: 17 runs and 1 wicket, impact 27."
    ];
    stubLlm(JSON.stringify(lines), 900);
    await insertSeededBalls(1, 1);
    await plantMatch({
      innings: inningsState({ runs: 49, wickets: 2, legalBalls: 119 })
    });

    const started = Date.now();
    const ball = await simulateOneBallForMatch("demo", dot);
    const elapsed = Date.now() - started;
    expect(ball).not.toBeNull();
    expect(elapsed).toBeLessThan(600);
    expect(await InningsSummary.countDocuments({})).toBe(0);

    await flushPendingInningsSummariesForMatch("demo");
    const summary = await InningsSummary.findOne({ matchNumber: 1, innings: 1 }).lean();
    expect(summary).not.toBeNull();
    expect(summary.source).toBe("llm");
    expect(summary.highlights.map((highlight) => highlight.text)).toEqual(lines);
    const match = await Match.findById("demo").lean();
    expect(match.pendingSummaries).toEqual([]);
  });
});

describe("A2 pending summary healing and shape safety", () => {
  it("retains pending on a flush failure and heals on the next tick", async () => {
    await insertSeededBalls(5, 1);
    await plantMatch({
      matchNumber: 5,
      status: "innings_break",
      breakTicksLeft: 2,
      innings: inningsState({ number: 2, battingTeamIndex: 1, target: 50 }),
      pendingSummaries: [
        {
          matchNumber: 5,
          innings: 1,
          teamCode: "MUM",
          score: { runs: 49, wickets: 2, legalBalls: 18, overs: "3.0" }
        }
      ]
    });

    const updateSpy = vi
      .spyOn(InningsSummary, "updateOne")
      .mockRejectedValueOnce(new Error("injected summary write failure"));
    const logger = { warn: vi.fn() };
    const flushed = await flushPendingInningsSummariesForMatch("demo", logger);
    expect(flushed).toBe(false);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(await InningsSummary.countDocuments({})).toBe(0);
    const retained = await Match.findById("demo").lean();
    expect(retained.pendingSummaries).toHaveLength(1);
    expect(retained.pendingSummaries[0].matchNumber).toBe(5);
    expect(retained.pendingSummaries[0].innings).toBe(1);
    updateSpy.mockRestore();

    const ball = await simulateOneBallForMatch("demo", dot);
    expect(ball).toBeNull();
    await flushPendingInningsSummariesForMatch("demo");

    const summary = await InningsSummary.findOne({ matchNumber: 5, innings: 1 }).lean();
    expect(summary).not.toBeNull();
    expect(summary.source).toBe("template");
    expect(summary.topScorer).toEqual({
      name: "Aarav Shah",
      runs: 17,
      balls: 5,
      fours: 2,
      sixes: 1
    });
    expect(summary.highlights).toHaveLength(3);
    const healed = await Match.findById("demo").lean();
    expect(healed.pendingSummaries).toEqual([]);
    expect(healed.breakTicksLeft).toBe(1);
  });

  it("heals planted pending summaries through the global boot flush", async () => {
    await insertSeededBalls(6, 1);
    await plantMatch({
      matchNumber: 6,
      status: "innings_break",
      breakTicksLeft: 2,
      innings: inningsState({ number: 2, battingTeamIndex: 1, target: 50 }),
      pendingSummaries: [
        {
          matchNumber: 6,
          innings: 1,
          teamCode: "MUM",
          score: { runs: 49, wickets: 2, legalBalls: 18, overs: "3.0" }
        }
      ]
    });

    const logger = { warn: vi.fn() };
    expect(await flushPendingInningsSummaries(logger)).toBe(1);
    expect(logger.warn).not.toHaveBeenCalled();
    const summary = await InningsSummary.findOne({ matchNumber: 6, innings: 1 }).lean();
    expect(summary).not.toBeNull();
    expect(summary.teamCode).toBe("MUM");
    expect(summary.highlights).toHaveLength(3);
    const match = await Match.findById("demo").lean();
    expect(match.pendingSummaries).toEqual([]);
    expect(await flushPendingInningsSummaries(logger)).toBe(0);
    expect(await InningsSummary.countDocuments({})).toBe(1);
  });

  it("keeps pendingSummaries out of matchView and the match API shapes", async () => {
    const planted = await plantMatch({
      status: "innings_break",
      breakTicksLeft: 2,
      currentSeq: 19,
      innings: inningsState({ number: 2, battingTeamIndex: 1, target: 50 }),
      firstInningsScore: "MUM 49/2 (3.0 ov)",
      pendingSummaries: [
        {
          matchNumber: 1,
          innings: 1,
          teamCode: "MUM",
          score: { runs: 49, wickets: 2, legalBalls: 18, overs: "3.0" }
        }
      ]
    });
    expect(planted.pendingSummaries).toHaveLength(1);

    const view = matchView(planted);
    expect(Object.keys(view).sort()).toEqual(MATCH_VIEW_KEYS);
    expect(view).not.toHaveProperty("pendingSummaries");
    expect(JSON.stringify(view)).not.toContain("pendingSummaries");

    const single = await request(app).get("/api/matches/demo");
    expect(single.status).toBe(200);
    expect(Object.keys(single.body)).toEqual(["match"]);
    expect(Object.keys(single.body.match).sort()).toEqual(MATCH_VIEW_KEYS);
    expect(single.body.match).not.toHaveProperty("pendingSummaries");
    expect(JSON.stringify(single.body)).not.toContain("pendingSummaries");

    const list = await request(app).get("/api/matches");
    expect(list.status).toBe(200);
    expect(Object.keys(list.body)).toEqual(["matches"]);
    expect(list.body.matches).toHaveLength(1);
    expect(Object.keys(list.body.matches[0]).sort()).toEqual(
      [...MATCH_VIEW_KEYS, "paused"].sort()
    );
    expect(list.body.matches[0]).not.toHaveProperty("pendingSummaries");
    expect(JSON.stringify(list.body)).not.toContain("pendingSummaries");
  });
});

const VALID_DIGIT_LINES = [
  "Aarav Shah anchored MUM with 17 off 5 balls and 2 fours plus 1 six.",
  "Veer Saxena claimed 1 wicket for 32 runs in 2.0 overs.",
  "Over 2 brought 17 runs and 1 wicket with Rudra Pratap bowling."
];

const VALID_SPELLED_LINES = [
  "Aarav Shah led MUM with seventeen from five balls, hitting two fours and one six.",
  "Veer Saxena took one wicket for thirty-two runs in two overs.",
  "Over two swung it: seventeen runs and one wicket with Rudra Pratap bowling."
];

const GUARDRAIL_ATTACKS = [
  ["invented name", "Virat Kohli led MUM with 17 from 5 balls."],
  ["spelled-out invented number", "Aarav Shah smashed ninety-nine from 5 balls for MUM."],
  ["team score misattributed as digits", "Aarav Shah made 17 as MUM reached 49."],
  ["team score misattributed spelled out", "Aarav Shah made seventeen as MUM reached forty-nine."],
  ["other player name from another highlight", "Veer Saxena led MUM with 17 from 5 balls."],
  ["other player name from the innings", "Rohan Verma led MUM with 17 from 5 balls."]
];

describe("guardrail validateSummaryHighlight", () => {
  it("accepts valid digit phrasing for every highlight", () => {
    const payload = seededPayload();
    VALID_DIGIT_LINES.forEach((line, index) => {
      expect(validateSummaryHighlight(line, payload.highlights[index].facts), line).toBe(true);
    });
  });

  it("accepts valid spelled-out phrasing when every value matches the facts", () => {
    const payload = seededPayload();
    VALID_SPELLED_LINES.forEach((line, index) => {
      expect(validateSummaryHighlight(line, payload.highlights[index].facts), line).toBe(true);
    });
    expect(
      validateSummaryHighlight(
        "Aarav Shah hit a six and 2 fours in his 17 from 5 balls for MUM.",
        payload.highlights[0].facts
      )
    ).toBe(true);
  });

  it("rejects every attack against the top scorer facts", () => {
    const facts = seededPayload().highlights[0].facts;
    for (const [label, line] of GUARDRAIL_ATTACKS) {
      expect(validateSummaryHighlight(line, facts), label).toBe(false);
    }
    expect(validateSummaryHighlight("Kohli top-scored with 17 from 5 balls for MUM.", facts)).toBe(false);
    expect(
      validateSummaryHighlight("Aarav Shah and Kohli shared 17 from 5 balls for MUM.", facts)
    ).toBe(false);
    expect(validateSummaryHighlight("Aarav Shah led DEL with 17 from 5 balls.", facts)).toBe(false);
    expect(validateSummaryHighlight("Aarav Shah scored a half century for MUM.", facts)).toBe(false);
    expect(validateSummaryHighlight("Aarav Shah scored a century for MUM.", facts)).toBe(false);
  });

  it("extracts spelled number values including compounds and boundary nouns", () => {
    expect(spelledNumberValues("forty-nine")).toEqual([49]);
    expect(spelledNumberValues("ninety-nine")).toEqual([99]);
    expect(spelledNumberValues("seventeen from five balls")).toEqual([17, 5]);
    expect(spelledNumberValues("thirty-two runs in two overs")).toEqual([32, 2]);
    expect(spelledNumberValues("one hundred and seventeen")).toEqual([117]);
    expect(spelledNumberValues("a half century")).toEqual([50]);
    expect(spelledNumberValues("a century")).toEqual([100]);
    expect(spelledNumberValues("hit a six")).toEqual([]);
    expect(spelledNumberValues("one six")).toEqual([1]);
    expect(spelledNumberValues("2 fours and 1 six")).toEqual([]);
    expect(spelledNumberValues("no numbers here")).toEqual([]);
  });

  it("rejects a lowercase invented name", () => {
    const payload = seededPayload();
    const facts = payload.highlights[0].facts;
    expect(validateSummaryHighlight("virat kohli led MUM with 17 from 5 balls.", facts)).toBe(false);
    expect(validateSummaryHighlight("rohan verma led MUM with 17 from 5 balls.", facts)).toBe(false);
    expect(
      validateSummaryHighlight(
        "aarav shah led mum with 17 from 5 balls, hitting 2 fours and 1 six.",
        facts
      )
    ).toBe(true);
    expect(validateSummaryHighlight("Aarav Shah led MUM with 17.5 overs.", facts)).toBe(false);
    expect(
      validateSummaryHighlight(
        "Veer Saxena took 1 wicket for 32 runs in 2.0 overs.",
        payload.highlights[1].facts
      )
    ).toBe(true);
    expect(
      validateSummaryHighlight(
        "Veer Saxena took 1 wicket in 32.1 overs.",
        payload.highlights[1].facts
      )
    ).toBe(false);
  });
});

describe("guardrail generator fallback is atomic", () => {
  it("accepts valid digit LLM phrasing and marks the source llm", async () => {
    stubLlm(JSON.stringify(VALID_DIGIT_LINES));
    const enriched = await enrichInningsSummaryPayload(seededPayload());
    expect(enriched.source).toBe("llm");
    expect(enriched.highlights.map((highlight) => highlight.text)).toEqual(VALID_DIGIT_LINES);
  });

  it("accepts spelled-correct LLM phrasing and marks the source llm", async () => {
    stubLlm(JSON.stringify(VALID_SPELLED_LINES));
    const enriched = await enrichInningsSummaryPayload(seededPayload());
    expect(enriched.source).toBe("llm");
    expect(enriched.highlights.map((highlight) => highlight.text)).toEqual(VALID_SPELLED_LINES);
  });

  for (const [label, attackLine] of GUARDRAIL_ATTACKS) {
    it(`falls back to template on ${label} without adopting the valid lines`, async () => {
      const lines = [attackLine, VALID_DIGIT_LINES[1], VALID_DIGIT_LINES[2]];
      stubLlm(JSON.stringify(lines));
      const payload = seededPayload();
      const enriched = await enrichInningsSummaryPayload(payload);
      expect(enriched.source).toBe("template");
      expect(enriched.highlights.map((highlight) => highlight.text)).toEqual(
        payload.highlights.map((highlight) => highlight.text)
      );
      expect(enriched.highlights[1].text).not.toBe(VALID_DIGIT_LINES[1]);
      expect(enriched.highlights[2].text).not.toBe(VALID_DIGIT_LINES[2]);
      expect(enriched.highlights.map((highlight) => highlight.kind)).toEqual([
        "top_scorer",
        "best_bowler",
        "turning_point"
      ]);
    });
  }
});

const SUMMARY_VIEW_KEYS = [
  "bestBowler",
  "createdAt",
  "highlights",
  "highlightsHi",
  "id",
  "innings",
  "matchId",
  "matchNumber",
  "score",
  "source",
  "teamCode",
  "topScorer",
  "turningPointOver",
  "updatedAt"
];

describe("A3 summary API", () => {
  it("returns the exact empty shape with 200 when no summary exists yet", async () => {
    await plantMatch({ matchNumber: 9 });
    const res = await request(app).get("/api/matches/demo/summary");
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual([
      "matchId",
      "matchNumber",
      "summaries",
      "summary"
    ]);
    expect(res.body).toEqual({
      matchId: "demo",
      matchNumber: 9,
      summary: null,
      summaries: []
    });
  });

  it("returns 404 MATCH_NOT_FOUND for an unknown match", async () => {
    const res = await request(app).get("/api/matches/unknown-match/summary");
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("MATCH_NOT_FOUND");
    expect(res.body.error.message).toBe("Match not found");
    expect(res.body).not.toHaveProperty("summary");
    expect(res.body).not.toHaveProperty("summaries");
  });

  it("returns per-innings summaries ascending with the latest as summary and no facts", async () => {
    await plantMatch({ matchNumber: 4, status: "completed" });
    await recordInningsSummary(
      seededPayload({
        matchNumber: 4,
        innings: 2,
        teamCode: "DEL",
        score: { runs: 50, wickets: 4, legalBalls: 18, overs: "3.0" }
      })
    );
    await recordInningsSummary(seededPayload({ matchNumber: 4, innings: 1 }));
    await recordInningsSummary(seededPayload({ matchNumber: 3, innings: 1 }));

    const res = await request(app).get("/api/matches/demo/summary");
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual([
      "matchId",
      "matchNumber",
      "summaries",
      "summary"
    ]);
    expect(res.body.matchId).toBe("demo");
    expect(res.body.matchNumber).toBe(4);
    expect(res.body.summaries).toHaveLength(2);
    expect(res.body.summaries.map((summary) => summary.innings)).toEqual([1, 2]);
    expect(res.body.summaries.map((summary) => summary.matchNumber)).toEqual([4, 4]);
    expect(res.body.summaries.map((summary) => summary.teamCode)).toEqual(["MUM", "DEL"]);
    expect(res.body.summary).toEqual(res.body.summaries[1]);
    expect(res.body.summary.innings).toBe(2);
    expect(res.body.summary.score).toEqual({
      runs: 50,
      wickets: 4,
      legalBalls: 18,
      overs: "3.0"
    });
    for (const summary of res.body.summaries) {
      expect(Object.keys(summary).sort()).toEqual(SUMMARY_VIEW_KEYS);
      expect(summary.highlights).toHaveLength(3);
      expect(summary.highlights.map((highlight) => highlight.kind)).toEqual([
        "top_scorer",
        "best_bowler",
        "turning_point"
      ]);
      for (const highlight of summary.highlights) {
        expect(Object.keys(highlight).sort()).toEqual(["kind", "text"]);
      }
      expect(summary.topScorer).toEqual({
        name: "Aarav Shah",
        runs: 17,
        balls: 5,
        fours: 2,
        sixes: 1
      });
      expect(summary.bestBowler).toEqual({
        name: "Veer Saxena",
        wickets: 1,
        runsConceded: 32,
        legalBalls: 12,
        overs: "2.0"
      });
      expect(summary.turningPointOver).toEqual({
        over: 2,
        runs: 17,
        wickets: 1,
        bowler: "Rudra Pratap"
      });
      expect(summary.source).toBe("template");
    }
    expect(JSON.stringify(res.body)).not.toContain("facts");
    expect(JSON.stringify(res.body)).not.toContain("pendingSummaries");
  });
});

describe("A3 summary broadcast", () => {
  let server;
  let baseUrl;
  const sockets = [];

  function connect(matchId) {
    const ws = new WebSocket(`${baseUrl}/ws?matchId=${matchId}&since=0`);
    sockets.push(ws);
    const messages = [];
    ws.on("message", (data) => messages.push(JSON.parse(data.toString())));
    return { ws, messages };
  }

  function summaryMessages(client) {
    return client.messages.filter((message) => message.type === "innings_summary");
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
          reject(new Error("Timed out waiting for innings_summary broadcast"));
        }
      }, 10);
    });
  }

  function settle(ms = 350) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function plantSecondMatch() {
    config.matchCount = 2;
    await Match.create({
      _id: "match-2",
      teamCodes: ["BLR", "HYD"],
      matchNumber: 1,
      status: "live",
      breakTicksLeft: 0,
      result: null,
      currentSeq: 0,
      innings: inningsState(),
      firstInningsScore: null,
      firstInnings: null,
      pendingResult: null,
      pendingSummaries: []
    });
  }

  beforeAll(async () => {
    server = http.createServer(createApp());
    attachHub(server);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `ws://127.0.0.1:${server.address().port}`;
  });

  afterAll(async () => {
    for (const ws of sockets) ws.terminate();
    await new Promise((resolve) => server.close(resolve));
  });

  it("broadcasts to the correct room only and never re-broadcasts on re-flush or heal", async () => {
    await insertSeededBalls(11, 1);
    await plantMatch({
      matchNumber: 11,
      status: "innings_break",
      breakTicksLeft: 2,
      innings: inningsState({ number: 2, battingTeamIndex: 1, target: 50 }),
      pendingSummaries: [
        {
          matchNumber: 11,
          innings: 1,
          teamCode: "MUM",
          score: { runs: 49, wickets: 2, legalBalls: 18, overs: "3.0" }
        }
      ]
    });
    await plantSecondMatch();
    const demoClient = connect("demo");
    const otherClient = connect("match-2");
    await waitFor(
      () =>
        demoClient.messages.some((message) => message.type === "caught_up") &&
        otherClient.messages.some((message) => message.type === "caught_up")
    );

    expect(await flushPendingInningsSummariesForMatch("demo")).toBe(true);
    await waitFor(() => summaryMessages(demoClient).length === 1);
    await settle();

    const received = summaryMessages(demoClient);
    expect(received).toHaveLength(1);
    expect(received[0].matchId).toBe("demo");
    expect(Object.keys(received[0].summary).sort()).toEqual(SUMMARY_VIEW_KEYS);
    expect(received[0].summary.matchId).toBe("demo");
    expect(received[0].summary.matchNumber).toBe(11);
    expect(received[0].summary.innings).toBe(1);
    expect(received[0].summary.teamCode).toBe("MUM");
    expect(received[0].summary.source).toBe("template");
    expect(received[0].summary.highlights).toHaveLength(3);
    for (const highlight of received[0].summary.highlights) {
      expect(Object.keys(highlight).sort()).toEqual(["kind", "text"]);
    }
    expect(JSON.stringify(received[0])).not.toContain("facts");
    expect(summaryMessages(otherClient)).toHaveLength(0);

    expect(await flushPendingInningsSummariesForMatch("demo")).toBe(true);
    await settle();
    expect(summaryMessages(demoClient)).toHaveLength(1);
    expect(summaryMessages(otherClient)).toHaveLength(0);

    await Match.updateOne(
      { _id: "demo" },
      {
        $set: {
          pendingSummaries: [
            {
              matchNumber: 11,
              innings: 1,
              teamCode: "MUM",
              score: { runs: 49, wickets: 2, legalBalls: 18, overs: "3.0" }
            }
          ]
        }
      }
    );
    expect(await flushPendingInningsSummariesForMatch("demo")).toBe(true);
    await settle();
    expect(summaryMessages(demoClient)).toHaveLength(1);
    expect(summaryMessages(otherClient)).toHaveLength(0);
    const healed = await Match.findById("demo").lean();
    expect(healed.pendingSummaries).toEqual([]);
    expect(await InningsSummary.countDocuments({ matchNumber: 11 })).toBe(1);
  });

  it("does not broadcast when healing a summary that already exists", async () => {
    await plantMatch({
      matchNumber: 12,
      status: "innings_break",
      breakTicksLeft: 2,
      innings: inningsState({ number: 2, battingTeamIndex: 1, target: 50 }),
      pendingSummaries: []
    });
    await plantSecondMatch();
    const demoClient = connect("demo");
    const otherClient = connect("match-2");
    await waitFor(
      () =>
        demoClient.messages.some((message) => message.type === "caught_up") &&
        otherClient.messages.some((message) => message.type === "caught_up")
    );

    await recordInningsSummary(seededPayload({ matchNumber: 12, innings: 1 }));
    await settle(250);
    expect(summaryMessages(demoClient)).toHaveLength(0);

    await Match.updateOne(
      { _id: "demo" },
      {
        $set: {
          pendingSummaries: [
            {
              matchNumber: 12,
              innings: 1,
              teamCode: "MUM",
              score: { runs: 49, wickets: 2, legalBalls: 18, overs: "3.0" }
            }
          ]
        }
      }
    );
    expect(await flushPendingInningsSummariesForMatch("demo")).toBe(true);
    await settle();
    expect(summaryMessages(demoClient)).toHaveLength(0);
    expect(summaryMessages(otherClient)).toHaveLength(0);
    const healed = await Match.findById("demo").lean();
    expect(healed.pendingSummaries).toEqual([]);
    expect(await InningsSummary.countDocuments({ matchNumber: 12 })).toBe(1);
  });
});
