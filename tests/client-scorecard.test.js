import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ScorecardView, {
  SCORECARD_REFRESH_MS,
  ScorecardCard,
  extrasLine,
  fallOfWicketsLine,
  formatRate
} from "../client/src/components/ScorecardView.jsx";
import { aggregateMatchStats } from "../server/src/services/match-stats.js";
import { TEAM_POOL } from "../server/src/engine/teams.js";

globalThis.React = React;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function read(rel) {
  return readFileSync(path.join(root, rel), "utf8");
}

function ball(seq, innings, over, batter, bowler, batRuns, opts = {}) {
  const extraType = opts.extraType || "none";
  const extraRuns = opts.extraRuns || 0;
  return {
    matchId: "demo",
    seq,
    matchNumber: 1,
    innings,
    over,
    ballInOver: 1,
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

const seededStats = aggregateMatchStats({
  matchId: "demo",
  matchNumber: 1,
  status: "live",
  currentInnings: 2,
  teams: [TEAM_POOL[0], TEAM_POOL[1]],
  firstInningsBattingIndex: 0,
  target: 33,
  balls: [
    ball(1, 1, 1, "Aarav Shah", "Veer Saxena", 4),
    ball(2, 1, 1, "Rohan Verma", "Veer Saxena", 6),
    ball(3, 1, 1, "Rohan Verma", "Veer Saxena", 0, { extraType: "wide", extraRuns: 1 }),
    ball(4, 1, 1, "Rohan Verma", "Veer Saxena", 0, { wicket: true }),
    ball(5, 1, 1, "Ishaan Rao", "Veer Saxena", 1, { extraType: "noball", extraRuns: 1 }),
    ball(6, 1, 1, "Ishaan Rao", "Veer Saxena", 2),
    ball(7, 1, 1, "Aarav Shah", "Veer Saxena", 1),
    ball(8, 1, 1, "Ishaan Rao", "Veer Saxena", 6),
    ball(9, 2, 1, "Kabir Singh", "Yash Thakur", 4),
    ball(10, 2, 1, "Arjun Malhotra", "Yash Thakur", 0, { wicket: true }),
    ball(11, 2, 1, "Reyansh Gupta", "Yash Thakur", 6)
  ]
});

function renderCard(overrides = {}) {
  return renderToStaticMarkup(
    React.createElement(ScorecardCard, {
      stats: seededStats,
      selectedInnings: 1,
      onSelectInnings: () => {},
      loading: false,
      error: "",
      onRetry: () => {},
      ...overrides
    })
  );
}

describe("scorecard helpers", () => {
  it("formats rates and extras honestly", () => {
    expect(formatRate(null)).toBe("-");
    expect(formatRate(266.666)).toBe("266.67");
    expect(extrasLine({ total: 2, wides: 1, wideCount: 1, noBalls: 1, noBallCount: 1, byes: 0, legByes: 0 }))
      .toBe("Extras 2 (wd 1, nb 1)");
    expect(extrasLine({ total: 0, wides: 0, wideCount: 0, noBalls: 0, noBallCount: 0, byes: 0, legByes: 0 }))
      .toBe("Extras 0");
    expect(fallOfWicketsLine([{ wicket: 1, score: 11, batter: "Rohan Verma", over: "0.3" }]))
      .toBe("1-11 (Rohan Verma, 0.3 ov)");
    expect(fallOfWicketsLine([])).toBe("");
  });
});

describe("ScorecardCard SSR", () => {
  it("renders the seeded first innings card", () => {
    const html = renderCard();
    expect(html).toContain("Scorecard");
    expect(html).toContain("1st innings");
    expect(html).toContain("2nd innings");
    expect(html).toContain("MUM 22/1");
    expect(html).toContain("DEL 10/1");
    expect(html).toContain("Mumbai Meteors");
    expect(html).toContain("22/1");
    expect(html).toContain("Aarav Shah");
    expect(html).toContain("not out");
    expect(html).toContain("b Veer Saxena");
    expect(html).toContain("Extras 2 (wd 1, nb 1)");
    expect(html).toContain("Did not bat:");
    expect(html).toContain("Nikhil Menon");
    expect(html).toContain("Fall of wickets:");
    expect(html).toContain("1-11 (Rohan Verma, 0.3 ov)");
    expect(html).toContain("Veer Saxena");
    expect(html).toContain("Econ");
    expect(html).toContain('aria-pressed="true"');
  });

  it("marks not-out batters with an asterisk", () => {
    const html = renderCard();
    expect(html).toContain('Aarav Shah<span aria-label="not out">*</span>');
    expect(html).not.toContain('Rohan Verma<span aria-label="not out">*</span>');
  });

  it("switches to the second innings card", () => {
    const html = renderCard({ selectedInnings: 2 });
    expect(html).toContain("Delhi Dynamos");
    expect(html).toContain("10/1");
    expect(html).toContain("Target 33");
    expect(html).toContain("Kabir Singh");
    expect(html).toContain("b Yash Thakur");
    expect(html).toContain("Extras 0");
    expect(html).not.toContain("b Veer Saxena");
  });

  it("renders the empty second innings state", () => {
    const emptyStats = aggregateMatchStats({
      matchId: "demo",
      matchNumber: 1,
      status: "live",
      currentInnings: 1,
      teams: [TEAM_POOL[0], TEAM_POOL[1]],
      firstInningsBattingIndex: 0,
      target: null,
      balls: [ball(1, 1, 1, "Aarav Shah", "Veer Saxena", 4)]
    });
    const html = renderCard({ stats: emptyStats, selectedInnings: 2 });
    expect(html).toContain("Second innings has not started yet.");
    expect(html).toContain("DEL 0/0");
    expect(html).toContain("Did not bat:");
    expect(html).toContain("Kabir Singh");
  });

  it("renders loading and error states", () => {
    const loading = renderCard({ stats: null, loading: true });
    expect(loading).toContain("Loading scorecard...");
    expect(loading).toContain('aria-busy="true"');
    const failed = renderCard({
      stats: null,
      loading: false,
      error: "Scorecard could not load. It will retry as balls arrive."
    });
    expect(failed).toContain('role="alert"');
    expect(failed).toContain("Scorecard could not load.");
    expect(failed).toContain("Retry");
  });

  it("keeps stale data visible with an error note", () => {
    const html = renderCard({ error: "Scorecard could not load. It will retry as balls arrive." });
    expect(html).toContain("Aarav Shah");
    expect(html).toContain("scorecard-stale");
  });
});

describe("ScorecardView wiring", () => {
  it("is mounted as a stacked card in App with live balls", () => {
    const appSource = read("client/src/App.jsx");
    expect(appSource).toContain('import ScorecardView from "./components/ScorecardView.jsx"');
    expect(appSource).toContain("<ScorecardView");
    expect(appSource).toContain("matchId={selectedMatchId}");
    expect(appSource).toContain("balls={balls}");
    expect(typeof ScorecardView).toBe("function");
  });

  it("fetches stats for the selected match and throttles ball refresh", () => {
    const source = read("client/src/components/ScorecardView.jsx");
    expect(source).toContain("fetch(`/api/matches/${matchId}/stats`)");
    expect(SCORECARD_REFRESH_MS).toBeGreaterThanOrEqual(3000);
    expect(source).toContain("latestSeq");
    expect(source).toContain("setTimeout(load, wait)");
  });

  it("scrolls tables inside the card only", () => {
    const styles = read("client/src/styles.css");
    expect(styles).toContain(".scorecard-scroll { overflow-x: auto;");
    expect(styles).toContain(".scorecard-card { margin-top: 20px; min-width: 0; }");
    expect(styles).toContain("font-variant-numeric: tabular-nums");
  });
});
