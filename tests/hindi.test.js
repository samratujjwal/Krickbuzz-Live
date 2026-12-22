import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { config } from "../server/src/config.js";
import { connectDb, disconnectDb } from "../server/src/db.js";
import {
  buildTemplateHighlightsHi,
  hindiCommentaryFor,
  hindiTokens,
  milestoneCrossed,
  normalizeHindiDigits,
  validateHindiLine
} from "../server/src/hindi.js";
import { applyOutcome, createInnings } from "../server/src/engine/scoring.js";
import { enrichBall } from "../server/src/ai/commentary.js";
import {
  buildInningsSummaryPayload,
  enrichInningsSummaryPayload
} from "../server/src/services/innings-summary.js";
import { AiQuota, Ball, InningsSummary } from "../server/src/models.js";
import { ballView, summaryView } from "../server/src/views.js";

const originalFetch = globalThis.fetch;
const batter = "Aarav Shah";
const bowler = "Veer Saxena";
const devanagari = /[\u0900-\u097F]/;

function stubLlm(content) {
  config.ai.groqKey = "test-groq-key";
  config.ai.geminiKey = "";
  const fetchMock = vi.fn(async () => ({
    ok: true,
    json: async () => ({ choices: [{ message: { content } }] })
  }));
  globalThis.fetch = fetchMock;
  return fetchMock;
}

function resetAi() {
  config.ai.groqKey = "";
  config.ai.geminiKey = "";
  globalThis.fetch = originalFetch;
}

function digitTokens(line) {
  return hindiTokens(line)
    .filter((token) => /^[0-9\u0966-\u096F]/.test(token))
    .map((token) => normalizeHindiDigits(token));
}

const TEMPLATE_CASES = [
  {
    label: "dot ball",
    outcome: { batRuns: 0, extraType: "none", extraRuns: 0, wicket: false },
    state: { runs: 20, wickets: 1 },
    expected: "Veer Saxena ने Aarav Shah को छकाया। डॉट बॉल, दबाव बढ़ रहा है।",
    digits: []
  },
  {
    label: "single",
    outcome: { batRuns: 1, extraType: "none", extraRuns: 0, wicket: false },
    state: { runs: 21, wickets: 1 },
    expected: "Aarav Shah ने Veer Saxena की गेंद पर एक रन लिया।",
    digits: []
  },
  {
    label: "two runs",
    outcome: { batRuns: 2, extraType: "none", extraRuns: 0, wicket: false },
    state: { runs: 22, wickets: 1 },
    expected: "Aarav Shah ने Veer Saxena की गेंद को गैप में खेलकर 2 रन पूरे किए।",
    digits: ["2"]
  },
  {
    label: "three runs",
    outcome: { batRuns: 3, extraType: "none", extraRuns: 0, wicket: false },
    state: { runs: 23, wickets: 1 },
    expected: "Aarav Shah ने Veer Saxena की गेंद को गैप में खेलकर 3 रन पूरे किए।",
    digits: ["3"]
  },
  {
    label: "four",
    outcome: { batRuns: 4, extraType: "none", extraRuns: 0, wicket: false },
    state: { runs: 24, wickets: 1 },
    expected: "Aarav Shah ने Veer Saxena की गेंद को गैप में खेला। चौका, चार रन।",
    digits: []
  },
  {
    label: "six",
    outcome: { batRuns: 6, extraType: "none", extraRuns: 0, wicket: false },
    state: { runs: 26, wickets: 1 },
    expected: "Aarav Shah ने Veer Saxena को सीमा रेखा के पार भेजा। छक्का, छह रन।",
    digits: []
  },
  {
    label: "wicket",
    outcome: { batRuns: 0, extraType: "none", extraRuns: 0, wicket: true },
    state: { runs: 20, wickets: 3 },
    expected: "Veer Saxena ने विकेट लिया। Aarav Shah आउट, बल्लेबाज़ी टीम का 3वाँ विकेट गिरा।",
    digits: ["3"]
  },
  {
    label: "wide",
    outcome: { batRuns: 0, extraType: "wide", extraRuns: 1, wicket: false },
    state: { runs: 21, wickets: 1 },
    expected: "Veer Saxena की गेंद लेग साइड से बाहर। वाइड, एक अतिरिक्त रन जुड़ा।",
    digits: []
  },
  {
    label: "no-ball without bat runs",
    outcome: { batRuns: 0, extraType: "noball", extraRuns: 1, wicket: false },
    state: { runs: 21, wickets: 1 },
    expected: "Veer Saxena ने ओवरस्टेप किया। नो-बॉल।",
    digits: []
  },
  {
    label: "no-ball with bat runs",
    outcome: { batRuns: 2, extraType: "noball", extraRuns: 1, wicket: false },
    state: { runs: 23, wickets: 1 },
    expected: "Veer Saxena ने ओवरस्टेप किया। नो-बॉल, और Aarav Shah ने 2 रन और लिए।",
    digits: ["2"]
  }
];

function factNumbersFor(outcome, state) {
  const runs = (outcome.batRuns || 0) + (outcome.extraRuns || 0);
  const mark = milestoneCrossed(state.runs - runs, state.runs);
  return [
    outcome.batRuns,
    outcome.extraRuns,
    runs,
    state.runs,
    state.wickets,
    ...(mark === null ? [] : [mark])
  ];
}

describe("A5 Hindi commentary templates", () => {
  for (const testCase of TEMPLATE_CASES) {
    it(`builds the exact one-line Devanagari template for a ${testCase.label}`, () => {
      const line = hindiCommentaryFor(testCase.outcome, batter, bowler, testCase.state);
      expect(line).toBe(testCase.expected);
      expect(line).not.toContain("\n");
      expect(line).toMatch(devanagari);
      expect(line.length).toBeLessThanOrEqual(180);
      expect(digitTokens(line)).toEqual(testCase.digits);
      expect(line).toContain(bowler);
      if (testCase.label !== "wide" && testCase.label !== "no-ball without bat runs") {
        expect(line).toContain(batter);
      }
    });

    it(`passes its own guardrail for a ${testCase.label}`, () => {
      const line = hindiCommentaryFor(testCase.outcome, batter, bowler, testCase.state);
      expect(
        validateHindiLine(line, {
          factNumbers: factNumbersFor(testCase.outcome, testCase.state),
          factNames: [batter, bowler]
        })
      ).toBe(true);
    });
  }

  it("appends the Hindi milestone clause only when a team mark is crossed", () => {
    const six = { batRuns: 6, extraType: "none", extraRuns: 0, wicket: false };
    const crossed = hindiCommentaryFor(six, batter, bowler, { runs: 52, wickets: 1 });
    expect(crossed).toBe(
      "Aarav Shah ने Veer Saxena को सीमा रेखा के पार भेजा। छक्का, छह रन। टीम का स्कोर 50 के पार पहुँचा।"
    );
    expect(digitTokens(crossed)).toEqual(["50"]);
    expect(
      validateHindiLine(crossed, {
        factNumbers: factNumbersFor(six, { runs: 52, wickets: 1 }),
        factNames: [batter, bowler]
      })
    ).toBe(true);

    const exactMark = hindiCommentaryFor(
      { batRuns: 1, extraType: "none", extraRuns: 0, wicket: false },
      batter,
      bowler,
      { runs: 50, wickets: 1 }
    );
    expect(exactMark).toContain("टीम का स्कोर 50 के पार पहुँचा।");

    const wideToHundred = hindiCommentaryFor(
      { batRuns: 0, extraType: "wide", extraRuns: 1, wicket: false },
      batter,
      bowler,
      { runs: 100, wickets: 2 }
    );
    expect(wideToHundred).toContain("टीम का स्कोर 100 के पार पहुँचा।");

    const alreadyPast = hindiCommentaryFor(
      { batRuns: 1, extraType: "none", extraRuns: 0, wicket: false },
      batter,
      bowler,
      { runs: 51, wickets: 1 }
    );
    expect(alreadyPast).not.toContain("के पार पहुँचा");
    expect(milestoneCrossed(49, 50)).toBe(50);
    expect(milestoneCrossed(50, 51)).toBeNull();
    expect(milestoneCrossed(148, 154)).toBe(150);
    expect(milestoneCrossed(10, 20)).toBeNull();
  });

  it("stamps commentaryHi and its template source on every applied ball", () => {
    const four = applyOutcome(createInnings(), {
      batRuns: 4,
      extraType: "none",
      extraRuns: 0,
      wicket: false
    });
    expect(four.ball.commentaryHi).toMatch(devanagari);
    expect(four.ball.commentaryHi).toContain("चौका, चार रन।");
    expect(four.ball.commentaryHiSource).toBe("template");
    expect(four.ball.commentaryHi).toContain(four.ball.batter);
    expect(four.ball.commentaryHi).toContain(four.ball.bowler);

    const beforeMilestone = { ...createInnings(), runs: 46, wickets: 2 };
    const six = applyOutcome(beforeMilestone, {
      batRuns: 6,
      extraType: "none",
      extraRuns: 0,
      wicket: false
    });
    expect(six.state.runs).toBe(52);
    expect(six.ball.commentaryHi).toContain("छक्का, छह रन। टीम का स्कोर 50 के पार पहुँचा।");

    const wicket = applyOutcome(
      { ...createInnings(), runs: 20, wickets: 2 },
      { batRuns: 0, extraType: "none", extraRuns: 0, wicket: true }
    );
    expect(wicket.ball.commentaryHi).toContain("टीम का 3वाँ विकेट गिरा।");
  });
});

describe("A5 Hindi guardrail", () => {
  const factNames = [batter, bowler, "Mumbai Meteors"];

  it("accepts a legit Hindi line with fact names, digits and spelled numbers", () => {
    expect(
      validateHindiLine("Aarav Shah ने Veer Saxena की गेंद को गैप में खेला। चौका, चार रन।", {
        factNumbers: [4, 0, 1, 2, 54, 3],
        factNames
      })
    ).toBe(true);
    expect(
      validateHindiLine("Aarav Shah ने ४ रन लिए।", { factNumbers: [4], factNames })
    ).toBe(true);
    expect(
      validateHindiLine("Aarav Shah ने 2 चौके और 1 छक्के लिए।", {
        factNumbers: [2, 1, 17, 5],
        factNames
      })
    ).toBe(true);
    expect(
      validateHindiLine("टीम का तीसरा विकेट गिरा।", { factNumbers: [3], factNames })
    ).toBe(true);
    expect(
      validateHindiLine("Veer Saxena ने 2.0 ओवर में 1 विकेट लिया।", {
        factNumbers: [1, 32, 2, 0],
        factNames,
        factDecimals: new Set(["2.0"])
      })
    ).toBe(true);
  });

  const attacks = [
    ["invented Devanagari name", "विराट कोहली ने चार रन लिए।", [4]],
    ["invented Devanagari name beside a fact name", "Aarav Shah और रोहित ने चार रन लिए।", [4]],
    ["shatak claimed on 54", "Aarav Shah ने शतक बनाया, कुल 54 रन।", [54, 5, 2, 1]],
    ["ardhshatak claimed on 17", "Aarav Shah ने अर्धशतक बनाया।", [17, 5, 2, 1]],
    ["chhakka claimed on a four", "Aarav Shah ने छक्का मारा, चार रन।", [4, 0, 1, 2]],
    ["chauka claimed on a six", "Aarav Shah ने चौका मारा, छह रन।", [6, 0, 1, 2]],
    ["spelled Hindi number mismatch", "Aarav Shah ने पचास रन बनाए।", [17, 5]],
    ["ordinal mismatch", "टीम का तीसरा विकेट गिरा।", [1, 4]],
    ["dozen claimed", "Aarav Shah ने दर्जन रन बनाए।", [17]],
    ["Devanagari-digit invention", "Aarav Shah ने ९९ रन बनाए।", [17, 5]],
    ["single Devanagari-digit invention", "Aarav Shah ने ९ रन लिए।", [4]],
    ["Latin non-fact name", "Virat Kohli ने चार रन लिए।", [4]],
    ["Latin name from another highlight", "Rohan Verma ने चार रन लिए।", [4]],
    ["Latin common word", "Aarav Shah scored चार रन।", [4]],
    ["emoji", "Aarav Shah ने चार रन लिए। 🔥", [4]],
    ["Bengali script", "Aarav Shah ने চার रन लिए।", [4]],
    ["Urdu script", "Aarav Shah نے چار रन लिए।", [4]],
    ["hashtag", "Aarav Shah ने चार रन लिए #cricket", [4]],
    ["invented decimal against factDecimals", "Veer Saxena ने 32.1 ओवर में गेंदबाज़ी की।", [1, 32, 2, 0]],
    ["unknown Devanagari vocabulary", "Aarav Shah ने शानदार छक्का जड़ा।", [6]]
  ];

  for (const [label, line, factNumbers] of attacks) {
    it(`rejects ${label}`, () => {
      expect(
        validateHindiLine(line, {
          factNumbers,
          factNames,
          factDecimals: new Set(["2.0"])
        }),
        label
      ).toBe(false);
    });
  }

  it("rejects empty, multiline, overlong and Devanagari-free lines", () => {
    expect(validateHindiLine("", { factNumbers: [4], factNames })).toBe(false);
    expect(validateHindiLine("   ", { factNumbers: [4], factNames })).toBe(false);
    expect(validateHindiLine(null, { factNumbers: [4], factNames })).toBe(false);
    expect(
      validateHindiLine("Aarav Shah ने चार रन लिए।\nशानदार खेल।", {
        factNumbers: [4],
        factNames
      })
    ).toBe(false);
    expect(
      validateHindiLine(`Aarav Shah ने चार रन लिए। ${"शानदार खेल। ".repeat(30)}`, {
        factNumbers: [4],
        factNames
      })
    ).toBe(false);
    expect(validateHindiLine("Aarav Shah 4", { factNumbers: [4], factNames })).toBe(false);
  });

  it("normalizes Devanagari digits for comparison", () => {
    expect(normalizeHindiDigits("०१२३४५६७८९")).toBe("0123456789");
    expect(normalizeHindiDigits("स्कोर ५४/३")).toBe("स्कोर 54/3");
  });
});

function seededBall(seq, over, batterName, bowlerName, batRuns, opts = {}) {
  return {
    seq,
    over,
    ballInOver: 1,
    batter: batterName,
    bowler: bowlerName,
    batRuns,
    runs: opts.runs ?? batRuns,
    extraType: opts.extraType || "none",
    extraRuns: opts.extraRuns || 0,
    legal: opts.legal ?? true,
    wicket: Boolean(opts.wicket)
  };
}

function seededPayload(overrides = {}) {
  const balls = [
    seededBall(1, 1, "Aarav Shah", "Veer Saxena", 4),
    seededBall(2, 1, "Aarav Shah", "Veer Saxena", 6),
    seededBall(3, 1, "Aarav Shah", "Veer Saxena", 0, {
      runs: 1,
      extraType: "wide",
      extraRuns: 1,
      legal: false
    }),
    seededBall(4, 1, "Aarav Shah", "Veer Saxena", 2),
    seededBall(5, 1, "Aarav Shah", "Veer Saxena", 4),
    seededBall(6, 1, "Aarav Shah", "Veer Saxena", 1),
    seededBall(7, 1, "Rohan Verma", "Veer Saxena", 0),
    seededBall(8, 2, "Rohan Verma", "Rudra Pratap", 6),
    seededBall(9, 2, "Rohan Verma", "Rudra Pratap", 4),
    seededBall(10, 2, "Rohan Verma", "Rudra Pratap", 0, { wicket: true }),
    seededBall(11, 2, "Ishaan Rao", "Rudra Pratap", 4),
    seededBall(12, 2, "Ishaan Rao", "Rudra Pratap", 1),
    seededBall(13, 2, "Dev Patel", "Rudra Pratap", 2),
    seededBall(14, 3, "Dev Patel", "Veer Saxena", 6),
    seededBall(15, 3, "Dev Patel", "Veer Saxena", 4),
    seededBall(16, 3, "Dev Patel", "Veer Saxena", 1),
    seededBall(17, 3, "Ishaan Rao", "Veer Saxena", 2),
    seededBall(18, 3, "Ishaan Rao", "Veer Saxena", 0, { wicket: true }),
    seededBall(19, 3, "Nikhil Menon", "Veer Saxena", 1)
  ];
  return buildInningsSummaryPayload({
    matchId: "demo",
    matchNumber: 1,
    innings: 1,
    teamCode: "MUM",
    score: { runs: 49, wickets: 2, legalBalls: 18, overs: "3.0" },
    balls,
    ...overrides
  });
}

const TEMPLATE_HIGHLIGHTS_HI = [
  {
    kind: "top_scorer",
    text: "Aarav Shah MUM के लिए सबसे ज़्यादा रन बनाने वाले बल्लेबाज़ रहे: 17 रन, 5 गेंदें (2 चौके, 1 छक्के)।"
  },
  {
    kind: "best_bowler",
    text: "Veer Saxena गेंदबाज़ों में सबसे अच्छे रहे: 2.0 ओवर में 1 विकेट, 32 रन दिए।"
  },
  {
    kind: "turning_point",
    text: "ओवर 2 ने पारी का रुख़ बदल दिया: 17 रन और 1 विकेट, गेंदबाज़ी Rudra Pratap की थी।"
  }
];

describe("A6 Hindi summary template", () => {
  it("builds exact Hindi highlights from the seeded facts", () => {
    const payload = seededPayload();
    expect(payload.highlightsHi).toEqual(TEMPLATE_HIGHLIGHTS_HI);
    for (const highlight of payload.highlightsHi) {
      expect(highlight.text).toMatch(devanagari);
      expect(highlight.text).not.toContain("\n");
      expect(highlight.text.length).toBeLessThanOrEqual(280);
      expect(Object.keys(highlight).sort()).toEqual(["kind", "text"]);
    }
    expect(digitTokens(payload.highlightsHi[0].text)).toEqual(["17", "5", "2", "1"]);
    expect(digitTokens(payload.highlightsHi[1].text)).toEqual(["2.0", "1", "32"]);
    expect(digitTokens(payload.highlightsHi[2].text)).toEqual(["2", "17", "1"]);
  });

  it("passes the Hindi guardrail against each highlight's own facts", () => {
    const payload = seededPayload();
    const factSets = [
      { factNumbers: [17, 5, 2, 1], factNames: ["Aarav Shah", "MUM"] },
      {
        factNumbers: [1, 32, 2, 0],
        factNames: ["Veer Saxena", "MUM"],
        factDecimals: new Set(["2.0"])
      },
      { factNumbers: [2, 17, 1, 27], factNames: ["Rudra Pratap", "MUM"] }
    ];
    payload.highlightsHi.forEach((highlight, index) => {
      expect(validateHindiLine(highlight.text, factSets[index]), highlight.kind).toBe(true);
    });
  });

  it("falls back to the Hindi score line when a fact is missing", () => {
    const highlightsHi = buildTemplateHighlightsHi({
      teamCode: "DEL",
      score: { runs: 31, wickets: 0, legalBalls: 8, overs: "1.2" },
      topScorer: null,
      bestBowler: null,
      turningPointOver: null
    });
    expect(highlightsHi.map((highlight) => highlight.kind)).toEqual([
      "top_scorer",
      "best_bowler",
      "turning_point"
    ]);
    for (const highlight of highlightsHi) {
      expect(highlight.text).toBe("DEL की पारी 1.2 ओवर में 31/0 पर खत्म हुई।");
      expect(
        validateHindiLine(highlight.text, {
          factNumbers: [31, 0, 1, 2],
          factNames: ["DEL"],
          factDecimals: new Set(["1.2"])
        })
      ).toBe(true);
    }
  });
});

describe("A5/A6 additive view shapes", () => {
  const ballFixture = {
    _id: "ball-1",
    matchId: "demo",
    matchNumber: 1,
    seq: 7,
    innings: 1,
    over: 2,
    ballInOver: 1,
    legal: true,
    runs: 4,
    batRuns: 4,
    extraType: "none",
    extraRuns: 0,
    wicket: false,
    batter,
    bowler,
    commentary: "Aarav Shah finds the gap off Veer Saxena. Four runs.",
    commentarySource: "template",
    commentaryHi: "Aarav Shah ने Veer Saxena की गेंद को गैप में खेला। चौका, चार रन।",
    commentaryHiSource: "template",
    scoreAfter: { runs: 54, wickets: 3, legalBalls: 17 },
    createdAt: new Date("2026-12-22T00:00:00.000Z")
  };

  it("exposes commentaryHi and commentaryHiSource on ballView", () => {
    const view = ballView(ballFixture);
    expect(Object.keys(view).sort()).toEqual([
      "ballInOver",
      "batRuns",
      "batter",
      "bowler",
      "commentary",
      "commentaryHi",
      "commentaryHiSource",
      "commentarySource",
      "createdAt",
      "extraRuns",
      "extraType",
      "id",
      "innings",
      "legal",
      "matchId",
      "matchNumber",
      "over",
      "runs",
      "scoreAfter",
      "seq",
      "type",
      "wicket"
    ]);
    expect(view.commentaryHi).toBe(ballFixture.commentaryHi);
    expect(view.commentaryHiSource).toBe("template");
    expect(view.commentary).toBe(ballFixture.commentary);
  });

  it("falls back to null Hindi and template source for an old ball", () => {
    const oldBall = { ...ballFixture };
    delete oldBall.commentaryHi;
    delete oldBall.commentaryHiSource;
    const view = ballView(oldBall);
    expect(view.commentaryHi).toBeNull();
    expect(view.commentaryHiSource).toBe("template");
    expect(view.commentary).toBe(ballFixture.commentary);
  });

  function summaryFixture(overrides = {}) {
    return {
      _id: "summary-1",
      matchId: "demo",
      matchNumber: 1,
      innings: 1,
      teamCode: "MUM",
      score: { runs: 49, wickets: 2, legalBalls: 18, overs: "3.0" },
      highlights: [
        { kind: "top_scorer", text: "Aarav Shah top-scored with 17 off 5 balls (2 fours, 1 six) for MUM.", facts: { secret: true } },
        { kind: "best_bowler", text: "Veer Saxena was the pick of the bowlers with 1 wicket for 32 runs in 2.0 overs.", facts: { secret: true } },
        { kind: "turning_point", text: "Over 2 swung the innings: 17 runs and 1 wicket with Rudra Pratap bowling.", facts: { secret: true } }
      ],
      highlightsHi: TEMPLATE_HIGHLIGHTS_HI.map((highlight) => ({ ...highlight, facts: { secret: true } })),
      topScorer: { name: "Aarav Shah", runs: 17, balls: 5, fours: 2, sixes: 1 },
      bestBowler: { name: "Veer Saxena", wickets: 1, runsConceded: 32, legalBalls: 12, overs: "2.0" },
      turningPointOver: { over: 2, runs: 17, wickets: 1, bowler: "Rudra Pratap" },
      source: "template",
      createdAt: new Date("2026-12-22T00:00:00.000Z"),
      updatedAt: new Date("2026-12-22T00:00:00.000Z"),
      ...overrides
    };
  }

  it("exposes highlightsHi kind/text only on summaryView, with no facts", () => {
    const view = summaryView(summaryFixture());
    expect(view.highlightsHi).toEqual(TEMPLATE_HIGHLIGHTS_HI);
    for (const highlight of view.highlightsHi) {
      expect(Object.keys(highlight).sort()).toEqual(["kind", "text"]);
    }
    expect(JSON.stringify(view)).not.toContain("facts");
    expect(view.highlights.map((highlight) => highlight.kind)).toEqual([
      "top_scorer",
      "best_bowler",
      "turning_point"
    ]);
  });

  it("falls back to an empty highlightsHi list for an old summary", () => {
    const oldSummary = summaryFixture();
    delete oldSummary.highlightsHi;
    const view = summaryView(oldSummary);
    expect(view.highlightsHi).toEqual([]);
    expect(view.highlights).toHaveLength(3);
    expect(summaryView(null)).toBeNull();
  });
});

beforeAll(async () => {
  resetAi();
  await connectDb(process.env.TEST_MONGODB_URI || "");
}, 180000);

beforeEach(async () => {
  resetAi();
  await Promise.all([Ball.deleteMany({}), AiQuota.deleteMany({}), InningsSummary.deleteMany({})]);
});

afterEach(() => {
  vi.restoreAllMocks();
  resetAi();
});

afterAll(async () => {
  resetAi();
  await disconnectDb();
}, 60000);

async function plantBall(overrides = {}) {
  return Ball.create({
    matchId: "demo",
    matchNumber: 1,
    seq: 1,
    innings: 1,
    over: 9,
    ballInOver: 2,
    legal: true,
    runs: 4,
    batRuns: 4,
    extraType: "none",
    extraRuns: 0,
    wicket: false,
    batter,
    bowler,
    commentary: "Aarav Shah finds the gap off Veer Saxena. Four runs.",
    commentarySource: "template",
    commentaryHi: "Aarav Shah ने Veer Saxena की गेंद को गैप में खेला। चौका, चार रन।",
    commentaryHiSource: "template",
    scoreAfter: { runs: 54, wickets: 3, legalBalls: 50 },
    ...overrides
  });
}

const matchFixture = {
  _id: "demo",
  teamCodes: ["MUM", "DEL"],
  innings: { battingTeamIndex: 0 }
};

describe("A5 commentary enrichment", () => {
  it("accepts a valid JSON {en,hi} reply in one call and stores both lines", async () => {
    const en = "Aarav Shah finds the gap off Veer Saxena and the score moves to 54 for 3.";
    const hi = "Aarav Shah ने Veer Saxena की गेंद को सीमा रेखा के पार भेजा। शानदार चौका, चार रन।";
    const fetchMock = stubLlm(JSON.stringify({ en, hi }));
    const ball = await plantBall();
    const updated = await enrichBall(ball.toObject(), matchFixture);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const prompt = JSON.parse(fetchMock.mock.calls[0][1].body).messages[0].content;
    expect(prompt).toContain('{"en": "...", "hi": "..."}');
    expect(updated).not.toBeNull();
    expect(updated.commentary).toBe(en);
    expect(updated.commentarySource).toBe("llm");
    expect(updated.commentaryHi).toBe(hi);
    expect(updated.commentaryHiSource).toBe("llm");
    const stored = await Ball.findById(ball._id).lean();
    expect(stored.commentary).toBe(en);
    expect(stored.commentaryHi).toBe(hi);
    expect(stored.commentaryHiSource).toBe("llm");
  });

  it("keeps the Hindi template when the Hindi line is rejected but English passes", async () => {
    const en = "Aarav Shah finds the gap off Veer Saxena and the score moves to 54 for 3.";
    const hi = "विराट कोहली ने छक्का मारा, कुल 99 रन।";
    stubLlm(JSON.stringify({ en, hi }));
    const ball = await plantBall();
    const updated = await enrichBall(ball.toObject(), matchFixture);
    expect(updated).not.toBeNull();
    expect(updated.commentary).toBe(en);
    expect(updated.commentarySource).toBe("llm");
    expect(updated.commentaryHi).toBe(ball.commentaryHi);
    expect(updated.commentaryHiSource).toBe("template");
    const stored = await Ball.findById(ball._id).lean();
    expect(stored.commentaryHi).toBe(ball.commentaryHi);
    expect(stored.commentaryHiSource).toBe("template");
  });

  it("treats a legacy plain-line reply as English only and keeps the Hindi template", async () => {
    const en = "Aarav Shah finds the gap off Veer Saxena and the score moves to 54 for 3.";
    stubLlm(en);
    const ball = await plantBall();
    const updated = await enrichBall(ball.toObject(), matchFixture);
    expect(updated).not.toBeNull();
    expect(updated.commentary).toBe(en);
    expect(updated.commentarySource).toBe("llm");
    expect(updated.commentaryHi).toBe(ball.commentaryHi);
    expect(updated.commentaryHiSource).toBe("template");
  });

  it("never calls the provider keyless and leaves the Hindi template stored", async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error("fetch must not be called keyless");
    });
    globalThis.fetch = fetchMock;
    const ball = await plantBall();
    const updated = await enrichBall(ball.toObject(), matchFixture);
    expect(updated).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    const stored = await Ball.findById(ball._id).lean();
    expect(stored.commentarySource).toBe("template");
    expect(stored.commentaryHi).toBe(ball.commentaryHi);
    expect(stored.commentaryHiSource).toBe("template");
  });

  it("rejects the whole enrichment when the English line invents a number", async () => {
    const en = "Aarav Shah smashes Veer Saxena away and the score moves to 99 for 3.";
    const hi = "Aarav Shah ने Veer Saxena की गेंद को सीमा रेखा के पार भेजा। शानदार चौका, चार रन।";
    stubLlm(JSON.stringify({ en, hi }));
    const ball = await plantBall();
    const updated = await enrichBall(ball.toObject(), matchFixture);
    expect(updated).toBeNull();
    const stored = await Ball.findById(ball._id).lean();
    expect(stored.commentary).toBe(ball.commentary);
    expect(stored.commentarySource).toBe("template");
    expect(stored.commentaryHi).toBe(ball.commentaryHi);
    expect(stored.commentaryHiSource).toBe("template");
  });
});

describe("A6 summary enrichment", () => {
  const englishLines = [
    "Aarav Shah led MUM with 17 from 5 balls, hitting 2 fours and 1 six.",
    "Veer Saxena took 1 wicket for 32 runs across 2.0 overs.",
    "Over 2 turned it: 17 runs and 1 wicket, impact 27."
  ];
  const hindiLines = [
    "Aarav Shah MUM के लिए सबसे अच्छे रहे: 17 रन, 5 गेंदें, 2 चौके और 1 छक्का।",
    "Veer Saxena ने 2.0 ओवर में 1 विकेट लिया और 32 रन दिए।",
    "ओवर 2 में 17 रन और 1 विकेट गिरा, गेंदबाज़ी Rudra Pratap की थी।"
  ];

  it("accepts valid LLM Hindi highlights beside the English lines in one call", async () => {
    const fetchMock = stubLlm(
      JSON.stringify({ highlights: englishLines, highlightsHi: hindiLines })
    );
    const enriched = await enrichInningsSummaryPayload(seededPayload());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const prompt = JSON.parse(fetchMock.mock.calls[0][1].body).messages[0].content;
    expect(prompt).toContain('"highlightsHi"');
    expect(enriched.source).toBe("llm");
    expect(enriched.highlights.map((highlight) => highlight.text)).toEqual(englishLines);
    expect(enriched.highlightsHi).toEqual([
      { kind: "top_scorer", text: hindiLines[0] },
      { kind: "best_bowler", text: hindiLines[1] },
      { kind: "turning_point", text: hindiLines[2] }
    ]);
  });

  it("falls back to the full Hindi template when any Hindi line is invalid", async () => {
    const badHindi = [...hindiLines];
    badHindi[1] = "Veer Saxena ने शतक बनाया और 32 रन दिए।";
    stubLlm(JSON.stringify({ highlights: englishLines, highlightsHi: badHindi }));
    const payload = seededPayload();
    const enriched = await enrichInningsSummaryPayload(payload);
    expect(enriched.source).toBe("llm");
    expect(enriched.highlights.map((highlight) => highlight.text)).toEqual(englishLines);
    expect(enriched.highlightsHi).toEqual(TEMPLATE_HIGHLIGHTS_HI);
    expect(enriched.highlightsHi.map((highlight) => highlight.text)).not.toContain(hindiLines[0]);
    expect(enriched.highlightsHi.map((highlight) => highlight.text)).not.toContain(hindiLines[2]);
  });

  it("keeps the Hindi template on a legacy array reply", async () => {
    stubLlm(JSON.stringify(englishLines));
    const enriched = await enrichInningsSummaryPayload(seededPayload());
    expect(enriched.source).toBe("llm");
    expect(enriched.highlights.map((highlight) => highlight.text)).toEqual(englishLines);
    expect(enriched.highlightsHi).toEqual(TEMPLATE_HIGHLIGHTS_HI);
  });

  it("keeps the Hindi template when highlightsHi is missing or the wrong length", async () => {
    stubLlm(JSON.stringify({ highlights: englishLines }));
    const missing = await enrichInningsSummaryPayload(seededPayload());
    expect(missing.source).toBe("llm");
    expect(missing.highlightsHi).toEqual(TEMPLATE_HIGHLIGHTS_HI);

    stubLlm(
      JSON.stringify({ highlights: englishLines, highlightsHi: hindiLines.slice(0, 2) })
    );
    const short = await enrichInningsSummaryPayload(seededPayload());
    expect(short.source).toBe("llm");
    expect(short.highlightsHi).toEqual(TEMPLATE_HIGHLIGHTS_HI);
  });

  it("stays on both templates and never calls the provider keyless", async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error("fetch must not be called keyless");
    });
    globalThis.fetch = fetchMock;
    const payload = seededPayload();
    const enriched = await enrichInningsSummaryPayload(payload);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(enriched.source).toBe("template");
    expect(enriched.highlights.map((highlight) => highlight.text)).toEqual(
      payload.highlights.map((highlight) => highlight.text)
    );
    expect(enriched.highlightsHi).toEqual(TEMPLATE_HIGHLIGHTS_HI);
  });

  it("persists highlightsHi through the model and rejects a two-entry list", async () => {
    const payload = seededPayload();
    await expect(new InningsSummary(payload).validate()).resolves.toBeUndefined();
    const two = { ...payload, highlightsHi: payload.highlightsHi.slice(0, 2) };
    await expect(new InningsSummary(two).validate()).rejects.toThrow(/zero or three/);
    const none = { ...payload, highlightsHi: [] };
    await expect(new InningsSummary(none).validate()).resolves.toBeUndefined();
    const overlong = {
      ...payload,
      highlightsHi: payload.highlightsHi.map((highlight, index) =>
        index === 0 ? { ...highlight, text: "क".repeat(281) } : highlight
      )
    };
    await expect(new InningsSummary(overlong).validate()).rejects.toThrow();
  });
});
