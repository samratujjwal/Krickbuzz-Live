import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  SHARE_CARD_SIZE,
  buildShareCardModel,
  canvasToPngBlob,
  createShareCardCanvas,
  deriveTopScorer,
  drawShareCard,
  ensureShareCardFonts
} from "../client/src/share-card.js";
import ShareCardButton from "../client/src/components/ShareCardButton.jsx";

globalThis.React = React;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function read(rel) {
  return readFileSync(path.join(root, rel), "utf8");
}

const buttonSource = read("client/src/components/ShareCardButton.jsx");
const appSource = read("client/src/App.jsx");
const styles = read("client/src/styles.css");

function matchFixture(overrides = {}) {
  const base = {
    id: "demo",
    matchNumber: 3,
    status: "live",
    innings: 1,
    teams: [
      { code: "MUM", name: "Mumbai Meteors" },
      { code: "JAI", name: "Jaipur Jaguars" }
    ],
    battingTeam: "MUM",
    bowlingTeam: "JAI",
    score: {
      runs: 86,
      wickets: 2,
      legalBalls: 30,
      overs: "5.0",
      crr: 17.2,
      projected: 344,
      target: null,
      runsNeeded: null,
      ballsLeft: 90
    },
    striker: "Aarav Shah",
    nonStriker: "Rohan Iyer",
    bowler: "Veer Saxena",
    thisOver: ["4", "1", "wd", "W"],
    firstInningsScore: null,
    result: null
  };
  return { ...base, ...overrides, score: { ...base.score, ...(overrides.score || {}) } };
}

function chaseFixture(overrides = {}) {
  return matchFixture({
    innings: 2,
    battingTeam: "JAI",
    bowlingTeam: "MUM",
    firstInningsScore: "MUM 150/8 (20.0 ov)",
    score: {
      runs: 101,
      wickets: 4,
      legalBalls: 72,
      overs: "12.0",
      crr: 8.42,
      projected: null,
      target: 151,
      runsNeeded: 50,
      ballsLeft: 48
    },
    ...overrides
  });
}

function summaryFixture(overrides = {}) {
  return {
    matchNumber: 3,
    innings: 1,
    teamCode: "MUM",
    highlights: [
      { kind: "top_scorer", text: "Aarav Shah top-scored with 42 off 18 balls for MUM." },
      { kind: "best_bowler", text: "Veer Saxena took 2 wickets for 21 runs." },
      { kind: "turning_point", text: "Over 4 swung the innings." },
      { kind: "extra", text: "A fourth highlight that must be capped." }
    ],
    topScorer: { name: "Aarav Shah", runs: 42, balls: 18, fours: 5, sixes: 2 },
    bestBowler: { name: "Veer Saxena", wickets: 2, runsConceded: 21, legalBalls: 18, overs: "3.0" },
    ...overrides
  };
}

function ballFixture(overrides = {}) {
  return {
    matchNumber: 3,
    innings: 1,
    over: 1,
    ballInOver: 1,
    seq: 1,
    legal: true,
    batter: "Aarav Shah",
    bowler: "Veer Saxena",
    batRuns: 0,
    extraType: "none",
    extraRuns: 0,
    wicket: false,
    ...overrides
  };
}

function tableFixture() {
  return [
    { position: 1, teamCode: "MUM", teamName: "Mumbai Meteors", played: 4, won: 3, lost: 1, tied: 0, points: 6, netRunRate: 1.234 },
    { position: 2, teamCode: "DEL", teamName: "Delhi Dynamos", played: 4, won: 3, lost: 1, tied: 0, points: 6, netRunRate: 0.5 },
    { position: 3, teamCode: "JAI", teamName: "Jaipur Jaguars", played: 4, won: 2, lost: 2, tied: 0, points: 4, netRunRate: -0.25 },
    { position: 4, teamCode: "CHE", teamName: "Chennai Chargers", played: 4, won: 2, lost: 2, tied: 0, points: 4, netRunRate: 0 },
    { position: 5, teamCode: "KOL", teamName: "Kolkata Knights", played: 4, won: 1, lost: 3, tied: 0, points: 2, netRunRate: -0.875 },
    { position: 6, teamCode: "HYD", teamName: "Hyderabad Hawks", played: 4, won: 1, lost: 3, tied: 0, points: 2, netRunRate: -1.5 },
    { position: 7, teamCode: "PUN", teamName: "Pune Panthers", played: 4, won: 0, lost: 4, tied: 0, points: 0, netRunRate: -2.125 },
    { position: 8, teamCode: "BLR", teamName: "Bengaluru Blasters", played: 4, won: 0, lost: 4, tied: 0, points: 0, netRunRate: -2.5 }
  ];
}

function recordingCtx() {
  const calls = { texts: [], rects: [], arcs: [] };
  const ctx = {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    font: "",
    textAlign: "left",
    textBaseline: "alphabetic",
    measureText(text) {
      return { width: String(text).length * 10 };
    },
    fillText(text, x, y) {
      calls.texts.push({ text: String(text), x, y, font: ctx.font, fillStyle: ctx.fillStyle });
    },
    fillRect(x, y, width, height) {
      calls.rects.push({ x, y, width, height, fillStyle: ctx.fillStyle });
    },
    beginPath() {},
    moveTo() {},
    lineTo() {},
    arcTo() {},
    closePath() {},
    stroke() {},
    fill() {},
    arc(x, y, radius) {
      calls.arcs.push({ x, y, radius });
    }
  };
  return { ctx, calls };
}

function drawnTexts(model) {
  const { ctx, calls } = recordingCtx();
  drawShareCard(ctx, model);
  return calls;
}

describe("A15 share card model mapping", () => {
  it("maps a live first innings exactly", () => {
    const model = buildShareCardModel({ match: matchFixture() });
    expect(model.brand).toBe("Krikbuzz Live");
    expect(model.matchId).toBe("demo");
    expect(model.matchNumber).toBe(3);
    expect(model.matchLabel).toBe("Mumbai Meteors vs Jaipur Jaguars");
    expect(model.battingTeam).toEqual({ code: "MUM", name: "Mumbai Meteors" });
    expect(model.bowlingTeam).toEqual({ code: "JAI", name: "Jaipur Jaguars" });
    expect(model.innings).toBe(1);
    expect(model.inningsLabel).toBe("1st innings");
    expect(model.statusLabel).toBe("LIVE");
    expect(model.scoreLine).toBe("86/2");
    expect(model.oversLine).toBe("5.0 ov");
    expect(model.contextLine).toBe("CRR 17.2 · Projected 344");
    expect(model.firstInningsLine).toBeNull();
    expect(model.resultLine).toBeNull();
    expect(model.summaryLine).toBeNull();
    expect(model.highlights).toEqual([]);
    expect(model.topScorer).toBeNull();
    expect(model.bestBowler).toBeNull();
    expect(model.atCrease).toEqual({
      striker: "Aarav Shah",
      nonStriker: "Rohan Iyer",
      bowler: "Veer Saxena",
      line: "Aarav Shah* · Rohan Iyer"
    });
    expect(model.thisOver).toEqual(["4", "1", "wd", "W"]);
    expect(model.pointsRows).toEqual([]);
    expect(model.shareText).toBe("MUM 86/2 (5.0 ov) — Mumbai Meteors vs Jaipur Jaguars, live on Krikbuzz Live");
    expect(model.fileName).toBe("krikbuzz-mum-86-2.png");
  });

  it("maps a chase with target context and first innings line", () => {
    const model = buildShareCardModel({ match: chaseFixture() });
    expect(model.inningsLabel).toBe("2nd innings");
    expect(model.battingTeam.code).toBe("JAI");
    expect(model.scoreLine).toBe("101/4");
    expect(model.oversLine).toBe("12.0 ov");
    expect(model.contextLine).toBe("Need 50 off 48 balls · CRR 8.42");
    expect(model.firstInningsLine).toBe("1st innings: MUM 150/8 (20.0 ov)");
    expect(model.shareText).toBe("JAI 101/4 (12.0 ov) — Mumbai Meteors vs Jaipur Jaguars, live on Krikbuzz Live");
    expect(model.fileName).toBe("krikbuzz-jai-101-4.png");
  });

  it("falls back to CRR only when projected is null and keeps a zero projection", () => {
    const noProjection = buildShareCardModel({ match: matchFixture({ score: { projected: null } }) });
    expect(noProjection.contextLine).toBe("CRR 17.2");
    const zeroProjection = buildShareCardModel({
      match: matchFixture({ score: { runs: 0, wickets: 0, legalBalls: 6, overs: "1.0", crr: 0, projected: 0 } })
    });
    expect(zeroProjection.contextLine).toBe("CRR 0 · Projected 0");
    expect(zeroProjection.scoreLine).toBe("0/0");
  });

  it("labels the innings break state the simulator actually produces", () => {
    const model = buildShareCardModel({
      match: chaseFixture({
        status: "innings_break",
        score: { runs: 0, wickets: 0, legalBalls: 0, overs: "0.0", crr: 0, projected: null, target: 151, runsNeeded: 151, ballsLeft: 120 },
        thisOver: []
      }),
      summary: summaryFixture()
    });
    expect(model.statusLabel).toBe("INNINGS BREAK");
    expect(model.scoreLine).toBe("0/0");
    expect(model.contextLine).toBe("Need 151 off 120 balls · CRR 0");
    expect(model.firstInningsLine).toBe("1st innings: MUM 150/8 (20.0 ov)");
    expect(model.topScorer.label).toBe("Top scorer · 1st innings");
    expect(model.bestBowler.label).toBe("Best bowler · 1st innings");
  });

  it("labels a completed match as RESULT with the result line winning over highlights", () => {
    const model = buildShareCardModel({
      match: chaseFixture({
        status: "completed",
        result: "Jaipur Jaguars won by 6 wickets",
        score: { runs: 151, wickets: 4, legalBalls: 100, overs: "16.4", crr: 9.06, projected: null, target: 151, runsNeeded: 0, ballsLeft: 20 }
      }),
      summary: summaryFixture({ innings: 2 })
    });
    expect(model.statusLabel).toBe("RESULT");
    expect(model.resultLine).toBe("Jaipur Jaguars won by 6 wickets");
    expect(model.summaryLine).toBe("Jaipur Jaguars won by 6 wickets");
    expect(model.scoreLine).toBe("151/4");
  });

  it("labels the post-result reset state as RESULT and ignores the old match summary", () => {
    const model = buildShareCardModel({
      match: matchFixture({
        matchNumber: 4,
        status: "innings_break",
        result: "Jaipur Jaguars won by 6 wickets",
        score: { runs: 0, wickets: 0, legalBalls: 0, overs: "0.0", crr: 0, projected: null, ballsLeft: 120 },
        thisOver: []
      }),
      summary: summaryFixture(),
      balls: [ballFixture({ batRuns: 6 })]
    });
    expect(model.statusLabel).toBe("RESULT");
    expect(model.contextLine).toBe("Jaipur Jaguars won by 6 wickets");
    expect(model.summaryLine).toBeNull();
    expect(model.topScorer).toBeNull();
    expect(model.bestBowler).toBeNull();
    expect(model.highlights).toEqual([]);
  });

  it("returns null for missing or malformed match input", () => {
    expect(buildShareCardModel()).toBeNull();
    expect(buildShareCardModel({})).toBeNull();
    expect(buildShareCardModel({ match: null })).toBeNull();
    expect(buildShareCardModel({ match: { teams: matchFixture().teams } })).toBeNull();
    expect(buildShareCardModel({ match: matchFixture({ teams: [{ code: "MUM", name: "Mumbai Meteors" }] }) })).toBeNull();
    expect(buildShareCardModel({ match: matchFixture({ teams: "MUM" }) })).toBeNull();
    expect(buildShareCardModel({ match: { ...matchFixture(), score: null } })).toBeNull();
  });

  it("degrades unknown batting and bowling codes to the code itself", () => {
    const model = buildShareCardModel({ match: matchFixture({ battingTeam: "XXX", bowlingTeam: undefined }) });
    expect(model.battingTeam).toEqual({ code: "XXX", name: "XXX" });
    expect(model.bowlingTeam).toEqual({ code: "", name: "" });
    expect(model.fileName).toBe("krikbuzz-xxx-86-2.png");
  });

  it("copies thisOver so mutating the model cannot mutate match state", () => {
    const match = matchFixture({ thisOver: ["wd", "1nb", "W", "6"] });
    const model = buildShareCardModel({ match });
    model.thisOver.push("4");
    expect(match.thisOver).toEqual(["wd", "1nb", "W", "6"]);
    const missing = buildShareCardModel({ match: matchFixture({ thisOver: undefined }) });
    expect(missing.thisOver).toEqual([]);
  });

  it("maps at-crease fallback fields and drops it without a striker", () => {
    const noPartner = buildShareCardModel({ match: matchFixture({ nonStriker: null, bowler: null }) });
    expect(noPartner.atCrease).toEqual({ striker: "Aarav Shah", nonStriker: "", bowler: "", line: "Aarav Shah* · " });
    const noStriker = buildShareCardModel({ match: matchFixture({ striker: null }) });
    expect(noStriker.atCrease).toBeNull();
  });
});

describe("A15 share card top scorer and best bowler precedence", () => {
  it("prefers the same-match summary top scorer over balls-derived numbers", () => {
    const model = buildShareCardModel({
      match: matchFixture({ score: { legalBalls: 2 } }),
      summary: summaryFixture(),
      balls: [
        ballFixture({ batRuns: 6 }),
        ballFixture({ seq: 2, ballInOver: 2, batter: "Rohan Iyer", batRuns: 4 })
      ]
    });
    expect(model.topScorer).toMatchObject({ name: "Aarav Shah", runs: 42, balls: 18, fours: 5, sixes: 2, label: "Top scorer" });
    expect(model.topScorer.line).toBe("Aarav Shah 42 off 18");
    expect(model.bestBowler).toMatchObject({ name: "Veer Saxena", wickets: 2, runsConceded: 21, overs: "3.0", label: "Best bowler" });
    expect(model.bestBowler.line).toBe("Veer Saxena 2/21 in 3.0 ov");
    expect(model.highlights).toHaveLength(3);
    expect(model.summaryLine).toBe("Aarav Shah top-scored with 42 off 18 balls for MUM.");
  });

  it("ignores a summary from a different match number and derives from balls instead", () => {
    const model = buildShareCardModel({
      match: matchFixture({ score: { legalBalls: 2, runs: 10 } }),
      summary: summaryFixture({ matchNumber: 2 }),
      balls: [
        ballFixture({ batRuns: 6 }),
        ballFixture({ seq: 2, ballInOver: 2, batter: "Rohan Iyer", batRuns: 4 })
      ]
    });
    expect(model.topScorer).toMatchObject({ name: "Aarav Shah", runs: 6, balls: 1, label: "Top scorer so far" });
    expect(model.bestBowler).toBeNull();
    expect(model.highlights).toEqual([]);
    expect(model.summaryLine).toBeNull();
  });

  it("labels summary figures from the other innings of the same match", () => {
    const model = buildShareCardModel({ match: chaseFixture(), summary: summaryFixture({ innings: 1 }) });
    expect(model.topScorer.label).toBe("Top scorer · 1st innings");
    expect(model.bestBowler.label).toBe("Best bowler · 1st innings");
    const sameInnings = buildShareCardModel({ match: chaseFixture(), summary: summaryFixture({ innings: 2 }) });
    expect(sameInnings.topScorer.label).toBe("Top scorer");
    expect(sameInnings.bestBowler.label).toBe("Best bowler");
  });

  it("derives exact runs, balls faced, fours and sixes from complete coverage", () => {
    const match = matchFixture({ score: { legalBalls: 5 } });
    const balls = [
      ballFixture({ batRuns: 4 }),
      ballFixture({ seq: 2, ballInOver: 2, batRuns: 0, extraType: "wide", extraRuns: 1, legal: false }),
      ballFixture({ seq: 3, ballInOver: 2, batRuns: 1, extraType: "noball", extraRuns: 1, legal: false }),
      ballFixture({ seq: 4, ballInOver: 2, batRuns: 6 }),
      ballFixture({ seq: 5, ballInOver: 3, batter: "Rohan Iyer", batRuns: 4 }),
      ballFixture({ seq: 6, ballInOver: 4, batter: "Rohan Iyer", batRuns: 4 }),
      ballFixture({ seq: 7, ballInOver: 5, batter: "Rohan Iyer", batRuns: 0, wicket: true })
    ];
    expect(deriveTopScorer(match, balls)).toEqual({ name: "Aarav Shah", runs: 11, balls: 3, fours: 1, sixes: 1 });
  });

  it("breaks derived ties by fewer balls faced, then by name", () => {
    const fewerBalls = deriveTopScorer(matchFixture({ score: { legalBalls: 3 } }), [
      ballFixture({ batter: "Zaid Khan", batRuns: 4 }),
      ballFixture({ seq: 2, ballInOver: 2, batter: "Zaid Khan", batRuns: 2 }),
      ballFixture({ seq: 3, ballInOver: 3, batter: "Aarav Shah", batRuns: 6 })
    ]);
    expect(fewerBalls.name).toBe("Aarav Shah");
    const byName = deriveTopScorer(matchFixture({ score: { legalBalls: 2 } }), [
      ballFixture({ batter: "Zaid Khan", batRuns: 4 }),
      ballFixture({ seq: 2, ballInOver: 2, batter: "Aarav Shah", batRuns: 4 })
    ]);
    expect(byName.name).toBe("Aarav Shah");
  });

  it("returns null when balls start mid-innings, the 50-ball window case", () => {
    const match = matchFixture({ score: { legalBalls: 60 } });
    const balls = [
      ballFixture({ over: 10, ballInOver: 1, seq: 61, batRuns: 6 }),
      ballFixture({ over: 10, ballInOver: 2, seq: 62, batRuns: 6 })
    ];
    expect(deriveTopScorer(match, balls)).toBeNull();
    expect(buildShareCardModel({ match, balls }).topScorer).toBeNull();
  });

  it("returns null when balls have the first delivery but a coverage gap after it", () => {
    const match = matchFixture({ score: { legalBalls: 30 } });
    const balls = [
      ballFixture({ batRuns: 6 }),
      ballFixture({ over: 5, ballInOver: 1, seq: 40, batter: "Rohan Iyer", batRuns: 4 })
    ];
    expect(deriveTopScorer(match, balls)).toBeNull();
    expect(buildShareCardModel({ match, balls }).topScorer).toBeNull();
  });

  it("never double counts a duplicated delivery", () => {
    const ball = ballFixture({ batRuns: 6 });
    const derived = deriveTopScorer(matchFixture({ score: { legalBalls: 1 } }), [ball, { ...ball }]);
    expect(derived === null || derived.runs === 6).toBe(true);
  });

  it("filters other matches and innings and returns null for scoreless or empty balls", () => {
    const match = matchFixture({ score: { legalBalls: 1 } });
    expect(deriveTopScorer(match, [])).toBeNull();
    expect(deriveTopScorer(match, null)).toBeNull();
    expect(deriveTopScorer(null, [ballFixture({ batRuns: 6 })])).toBeNull();
    expect(deriveTopScorer(match, [ballFixture({ batRuns: 0 })])).toBeNull();
    expect(deriveTopScorer(match, [
      ballFixture({ batRuns: 1 }),
      ballFixture({ seq: 2, matchNumber: 2, batRuns: 6 }),
      ballFixture({ seq: 3, innings: 2, batRuns: 6 })
    ])).toMatchObject({ runs: 1, balls: 1 });
  });
});

describe("A15 share card points rows", () => {
  it("caps rows at six, highlights both playing teams and signs NRR", () => {
    const model = buildShareCardModel({ match: matchFixture(), table: tableFixture() });
    expect(model.pointsRows).toHaveLength(6);
    expect(model.pointsRows.map((row) => row.teamCode)).toEqual(["MUM", "DEL", "JAI", "CHE", "KOL", "HYD"]);
    expect(model.pointsRows.map((row) => row.highlight)).toEqual([true, false, true, false, false, false]);
    expect(model.pointsRows.map((row) => row.netRunRateLine)).toEqual(["+1.234", "+0.500", "-0.250", "0.000", "-0.875", "-1.500"]);
    expect(model.pointsRows[0]).toMatchObject({ position: 1, played: 4, won: 3, lost: 1, tied: 0, points: 6, netRunRate: 1.234 });
  });

  it("defaults missing numeric fields and team name and tolerates a non-array table", () => {
    const model = buildShareCardModel({
      match: matchFixture(),
      table: [{ position: 1, teamCode: "MUM" }]
    });
    expect(model.pointsRows[0]).toMatchObject({
      teamName: "MUM",
      played: 0,
      won: 0,
      lost: 0,
      tied: 0,
      points: 0,
      netRunRate: 0,
      netRunRateLine: "0.000",
      highlight: true
    });
    expect(buildShareCardModel({ match: matchFixture(), table: "nope" }).pointsRows).toEqual([]);
    expect(buildShareCardModel({ match: matchFixture(), table: null }).pointsRows).toEqual([]);
  });
});

describe("A15 share card canvas drawing", () => {
  it("pins the card size at 1080 square", () => {
    expect(SHARE_CARD_SIZE).toBe(1080);
  });

  it("draws brand, status, score, context, chips, leaders and table for a full model", () => {
    const model = buildShareCardModel({
      match: matchFixture({ thisOver: ["wd", "1nb", "W", "4", "6", "1"] }),
      summary: summaryFixture(),
      table: tableFixture()
    });
    const calls = drawnTexts(model);
    const texts = calls.texts.map((entry) => entry.text);
    expect(calls.rects[0]).toEqual({ x: 0, y: 0, width: 1080, height: 1080, fillStyle: "#0e241a" });
    expect(texts).toContain("KRIKBUZZ LIVE");
    expect(texts).toContain("LIVE");
    expect(texts).toContain("Mumbai Meteors vs Jaipur Jaguars");
    expect(texts).toContain("MUM");
    expect(texts).toContain("· 1st innings");
    expect(texts).toContain("86/2");
    expect(texts).toContain("5.0 ov");
    expect(texts.join(" ")).toContain("CRR 17.2");
    expect(texts).toContain("THIS OVER");
    for (const chip of ["wd", "1nb", "W", "4", "6", "1"]) {
      expect(texts).toContain(chip);
    }
    expect(texts).toContain("TOP SCORER");
    expect(texts).toContain("Aarav Shah 42 off 18");
    expect(texts).toContain("BEST BOWLER");
    expect(texts).toContain("Veer Saxena 2/21 in 3.0 ov");
    expect(texts).toContain("POINTS TABLE");
    expect(texts).toContain("+1.234");
    expect(texts).toContain("-0.250");
    expect(texts).toContain("Krikbuzz Live");
    expect(texts).not.toContain("PUN");
  });

  it("draws every chip of an extras-extended over, not just the first six", () => {
    const model = buildShareCardModel({
      match: matchFixture({ thisOver: ["wd", "1nb", "W", "4", "6", "1", "2", "0"] })
    });
    const texts = drawnTexts(model).texts.map((entry) => entry.text);
    const chipTexts = texts.filter((text) => ["wd", "1nb", "W", "4", "6", "1", "2", "0"].includes(text));
    expect(chipTexts).toEqual(["wd", "1nb", "W", "4", "6", "1", "2", "0"]);
  });

  it("draws first innings line and chase context in the second innings", () => {
    const model = buildShareCardModel({ match: chaseFixture(), summary: summaryFixture() });
    const texts = drawnTexts(model).texts.map((entry) => entry.text);
    expect(texts).toContain("1st innings: MUM 150/8 (20.0 ov)");
    expect(texts.join(" ")).toContain("Need 50 off 48");
    expect(texts).toContain("TOP SCORER · 1ST INNINGS");
  });

  it("draws BREAK and RESULT status labels", () => {
    const breakModel = buildShareCardModel({
      match: chaseFixture({
        status: "innings_break",
        score: { runs: 0, wickets: 0, legalBalls: 0, overs: "0.0", crr: 0, projected: null, target: 151, runsNeeded: 151, ballsLeft: 120 }
      })
    });
    expect(drawnTexts(breakModel).texts.map((entry) => entry.text)).toContain("INNINGS BREAK");
    const resultModel = buildShareCardModel({
      match: matchFixture({
        matchNumber: 4,
        status: "innings_break",
        result: "Jaipur Jaguars won by 6 wickets",
        score: { runs: 0, wickets: 0, legalBalls: 0, overs: "0.0", crr: 0, projected: null, ballsLeft: 120 }
      })
    });
    const resultTexts = drawnTexts(resultModel).texts.map((entry) => entry.text);
    expect(resultTexts).toContain("RESULT");
    expect(resultTexts.join(" ")).toContain("Jaipur Jaguars won by 6 wickets");
  });

  it("falls back to at-the-crease blocks when no summary leaders exist", () => {
    const model = buildShareCardModel({ match: matchFixture() });
    const texts = drawnTexts(model).texts.map((entry) => entry.text);
    expect(texts).toContain("AT THE CREASE");
    expect(texts).toContain("Aarav Shah* · Rohan Iyer");
    expect(texts).toContain("BOWLING");
    expect(texts).toContain("Veer Saxena");
    expect(texts).toContain("Striker");
    expect(texts).toContain("Aarav Shah*");
    expect(texts).toContain("Non-striker");
    expect(texts).toContain("Rohan Iyer");
  });

  it("draws highlights when there is no points table", () => {
    const model = buildShareCardModel({ match: matchFixture(), summary: summaryFixture() });
    const texts = drawnTexts(model).texts.map((entry) => entry.text);
    expect(texts).toContain("HIGHLIGHTS");
    expect(texts.join(" ")).toContain("Veer Saxena took 2 wickets");
    expect(texts).not.toContain("POINTS TABLE");
  });

  it("does not throw on a minimal model with no crease, chips, summary or table", () => {
    const model = buildShareCardModel({
      match: matchFixture({ striker: null, nonStriker: null, bowler: null, thisOver: [] })
    });
    const { ctx, calls } = recordingCtx();
    expect(() => drawShareCard(ctx, model)).not.toThrow();
    expect(calls.texts.map((entry) => entry.text)).toContain("86/2");
  });

  it("creates a 1080x1080 canvas through a fake document and throws without a 2d context", () => {
    const { ctx, calls } = recordingCtx();
    const canvas = { width: 0, height: 0, getContext: (kind) => (kind === "2d" ? ctx : null) };
    const doc = { createElement: (tag) => (tag === "canvas" ? canvas : null) };
    const model = buildShareCardModel({ match: matchFixture() });
    expect(createShareCardCanvas(model, doc)).toBe(canvas);
    expect(canvas.width).toBe(1080);
    expect(canvas.height).toBe(1080);
    expect(calls.texts.map((entry) => entry.text)).toContain("86/2");
    const brokenDoc = { createElement: () => ({ width: 0, height: 0, getContext: () => null }) };
    expect(() => createShareCardCanvas(model, brokenDoc)).toThrow("Canvas is not available");
  });
});

describe("A15 share card blob and font helpers", () => {
  it("resolves the toBlob PNG and rejects a null blob", async () => {
    const blob = new Blob(["png"], { type: "image/png" });
    const okCanvas = { toBlob: (callback, type) => callback(type === "image/png" ? blob : null) };
    await expect(canvasToPngBlob(okCanvas)).resolves.toBe(blob);
    const nullCanvas = { toBlob: (callback) => callback(null) };
    await expect(canvasToPngBlob(nullCanvas)).rejects.toThrow("could not be created");
  });

  it("falls back to toDataURL when toBlob is unavailable and rejects garbage", async () => {
    const dataCanvas = { toDataURL: () => "data:image/png;base64,aGk=" };
    const blob = await canvasToPngBlob(dataCanvas);
    expect(blob.type).toBe("image/png");
    expect(await blob.text()).toBe("hi");
    const brokenCanvas = {
      toDataURL: () => {
        throw new Error("tainted");
      }
    };
    await expect(canvasToPngBlob(brokenCanvas)).rejects.toThrow("could not be created");
  });

  it("loads both Barlow families and tolerates a document without fonts", async () => {
    const loaded = [];
    const doc = { fonts: { load: (spec) => Promise.resolve(loaded.push(spec)) } };
    await ensureShareCardFonts(doc);
    expect(loaded).toHaveLength(4);
    expect(loaded.some((spec) => spec.includes("Barlow Condensed"))).toBe(true);
    expect(loaded.some((spec) => spec.includes('"Barlow"'))).toBe(true);
    await expect(ensureShareCardFonts({})).resolves.toBeUndefined();
    await expect(ensureShareCardFonts({ fonts: {} })).resolves.toBeUndefined();
  });
});

describe("A15 share card button", () => {
  it("renders an enabled 48px-plus share button with aria for a guest with a match", () => {
    const html = renderToStaticMarkup(
      React.createElement(ShareCardButton, { matchId: "demo", match: matchFixture(), balls: [] })
    );
    expect(html).toContain('class="share-card-btn"');
    expect(html).toContain('aria-label="Share scorecard image"');
    expect(html).toContain("Share scorecard");
    expect(html).toContain('aria-live="polite"');
    expect(html).not.toContain("disabled");
    expect(html).not.toContain("Sign in");
    const rule = styles.match(/\.share-card-btn \{[^}]*\}/)[0];
    expect(rule).toContain("min-height: 52px");
    expect(rule).toContain("min-width: 48px");
  });

  it("renders disabled without a match", () => {
    const html = renderToStaticMarkup(
      React.createElement(ShareCardButton, { matchId: "demo", match: null, balls: [] })
    );
    expect(html).toContain("disabled");
    expect(html).toContain("Share scorecard");
  });

  it("is wired into the scorebug without any sign-in gate", () => {
    const wiring = appSource.slice(appSource.indexOf("<ShareCardButton"), appSource.indexOf("<ShareCardButton") + 300);
    expect(wiring).toContain("matchId={selectedMatchId}");
    expect(wiring).toContain("match={match}");
    expect(wiring).toContain("balls={balls}");
    expect(wiring).toContain("liveSummary={liveSummary}");
    expect(wiring).not.toContain("user");
    expect(wiring).not.toContain("token");
  });

  it("gates Web Share on canShare files and falls back to PNG download", () => {
    expect(buttonSource).toContain('typeof navigator.canShare === "function"');
    expect(buttonSource).toContain("navigator.canShare(shareData)");
    expect(buttonSource).toContain("await navigator.share(shareData)");
    expect(buttonSource).toContain('new File([blob], model.fileName, { type: "image/png" })');
    expect(buttonSource).toContain("URL.createObjectURL(blob)");
    expect(buttonSource).toContain("link.download = model.fileName");
    expect(buttonSource).toContain("URL.revokeObjectURL(url)");
  });

  it("covers generating, shared, downloaded, cancelled and error outcomes", () => {
    expect(buttonSource).toContain('setState("generating")');
    expect(buttonSource).toContain('setState("shared")');
    expect(buttonSource).toContain('setState("downloaded")');
    expect(buttonSource).toContain('error.name === "AbortError"');
    expect(buttonSource).toContain("Share cancelled. The scorecard was not sent.");
    expect(buttonSource).toContain('setState("error")');
    expect(buttonSource).toContain("busyRef.current");
  });

  it("fetches summary and table and prefers a fresher live summary", () => {
    expect(buttonSource).toContain("/api/matches/${matchId}/summary");
    expect(buttonSource).toContain('fetch("/api/tournament/table")');
    expect(buttonSource).toContain("liveSummary.matchId === matchId");
    expect(buttonSource).toContain("liveSummary.innings >= summary.innings");
  });
});
