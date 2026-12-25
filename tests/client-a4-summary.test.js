import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import InningsSummaryCard, { mergeSummaryList } from "../client/src/components/InningsSummaryCard.jsx";

globalThis.React = React;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function read(rel) {
  return readFileSync(path.join(root, rel), "utf8");
}

const cardSource = read("client/src/components/InningsSummaryCard.jsx");
const i18nSource = read("client/src/i18n.js");
const appSource = read("client/src/App.jsx");
const styles = read("client/src/styles.css");

function summaryFixture(overrides = {}) {
  return {
    id: "summary-1",
    matchId: "demo",
    matchNumber: 1,
    innings: 1,
    teamCode: "MUM",
    score: { runs: 49, wickets: 2, legalBalls: 18, overs: "3.0" },
    highlights: [
      {
        kind: "top_scorer",
        text: "Aarav Shah top-scored with 17 off 5 balls (2 fours, 1 six) for MUM."
      },
      {
        kind: "best_bowler",
        text: "Veer Saxena was the pick of the bowlers with 1 wicket for 32 runs in 2.0 overs."
      },
      {
        kind: "turning_point",
        text: "Over 2 swung the innings: 17 runs and 1 wicket with Rudra Pratap bowling."
      }
    ],
    topScorer: { name: "Aarav Shah", runs: 17, balls: 5, fours: 2, sixes: 1 },
    bestBowler: { name: "Veer Saxena", wickets: 1, runsConceded: 32, legalBalls: 12, overs: "2.0" },
    turningPointOver: { over: 2, runs: 17, wickets: 1, bowler: "Rudra Pratap" },
    source: "template",
    ...overrides
  };
}

function matchFixture(overrides = {}) {
  return { matchNumber: 1, innings: 2, status: "innings_break", ...overrides };
}

function renderCard(props) {
  return renderToStaticMarkup(React.createElement(InningsSummaryCard, props));
}

describe("A4 summary card render", () => {
  it("renders three highlights and the stat lines at the break", () => {
    const html = renderCard({
      matchId: "demo",
      match: matchFixture(),
      liveSummary: summaryFixture()
    });
    expect(html).toContain('aria-label="Innings summary"');
    expect(html).toContain("<h2>Innings summary</h2>");
    expect(html).toContain("Template summary");
    expect(html).toContain("MUM");
    expect(html).toContain("49/2");
    expect(html).toContain("3.0 ov · 1st innings");
    expect(html.match(/<li>/g)).toHaveLength(3);
    expect(html).toContain("Aarav Shah top-scored with 17 off 5 balls (2 fours, 1 six) for MUM.");
    expect(html).toContain(
      "Veer Saxena was the pick of the bowlers with 1 wicket for 32 runs in 2.0 overs."
    );
    expect(html).toContain("Over 2 swung the innings: 17 runs and 1 wicket with Rudra Pratap bowling.");
    expect(html).toContain("Top scorer");
    expect(html).toContain("Aarav Shah 17 off 5 (2 fours, 1 six)");
    expect(html).toContain("Best bowler");
    expect(html).toContain("Veer Saxena 1/32 in 2.0 overs");
    expect(html).toContain("Turning point");
    expect(html).toContain("Over 2: 17 runs, 1 wicket, Rudra Pratap bowling");
    expect(html).not.toContain("Loading innings summary");
  });

  it("labels an llm summary as AI summary", () => {
    const html = renderCard({
      matchId: "demo",
      match: matchFixture({ status: "completed" }),
      liveSummary: summaryFixture({ source: "llm", innings: 2, teamCode: "DEL" })
    });
    expect(html).toContain("AI summary");
    expect(html).not.toContain("Template summary");
    expect(html).toContain("2nd innings");
  });

  it("stays visible during the live second innings once a summary exists", () => {
    const html = renderCard({
      matchId: "demo",
      match: matchFixture({ status: "live" }),
      liveSummary: summaryFixture()
    });
    expect(html).toContain('aria-label="Innings summary"');
    expect(html.match(/<li>/g)).toHaveLength(3);
  });

  it("is hidden while live with no summary and when there is no match", () => {
    expect(
      renderCard({
        matchId: "demo",
        match: matchFixture({ innings: 1, status: "live" }),
        liveSummary: null
      })
    ).toBe("");
    expect(renderCard({ matchId: "demo", match: null, liveSummary: null })).toBe("");
    expect(
      renderCard({ matchId: "demo", match: null, liveSummary: summaryFixture() })
    ).toBe("");
    expect(
      renderCard({
        matchId: "demo",
        match: matchFixture(),
        liveSummary: summaryFixture({ matchId: "match-2" })
      })
    ).not.toContain("<li>");
  });

  it("shows the loading state at the break before data arrives", () => {
    for (const status of ["innings_break", "completed"]) {
      const html = renderCard({
        matchId: "demo",
        match: matchFixture({ status }),
        liveSummary: null
      });
      expect(html, status).toContain('aria-label="Innings summary"');
      expect(html, status).toContain('aria-busy="true"');
      expect(html, status).toContain("Loading innings summary...");
      expect(html, status).not.toContain("<li>");
      expect(html, status).not.toContain("being prepared");
    }
  });

  it("has exactly one polite live region in every rendered state", () => {
    const withSummary = renderCard({
      matchId: "demo",
      match: matchFixture(),
      liveSummary: summaryFixture()
    });
    const loading = renderCard({
      matchId: "demo",
      match: matchFixture(),
      liveSummary: null
    });
    for (const html of [withSummary, loading]) {
      expect(html.match(/aria-live="polite"/g)).toHaveLength(1);
      expect(html.match(/aria-live=/g)).toHaveLength(1);
      expect(html).toContain('aria-atomic="true"');
    }
    expect(cardSource.match(/aria-live=/g)).toHaveLength(1);
    expect(cardSource).toContain('aria-live="polite"');
  });

  it("wires the summary endpoint, empty state and error state", () => {
    expect(cardSource).toContain("fetch(`/api/matches/${matchId}/summary`)");
    expect(i18nSource).toContain("The innings summary is being prepared.");
    expect(cardSource).toContain('t(lang, "summary.preparing")');
    expect(i18nSource).toContain("Innings summary could not load. Retrying shortly.");
    expect(cardSource).toContain('"summary.error"');
    expect(cardSource).toContain('role="alert"');
    expect(cardSource).toMatch(/setInterval\(load, 15000\)/);
    expect(cardSource).toMatch(/clearInterval\(timer\)/);
    expect(cardSource).toContain("summary-earlier");
    expect(cardSource).toContain("data.matchId === matchId");
    expect(cardSource).toContain("liveSummary.matchId === matchId");
  });

  it("is wired into App from the innings_summary socket message", () => {
    expect(appSource).toContain('import InningsSummaryCard from "./components/InningsSummaryCard.jsx";');
    expect(appSource).toContain('message.type === "innings_summary"');
    expect(appSource).toContain("setLiveSummary(message.summary)");
    expect(appSource).toContain("<InningsSummaryCard");
    expect(appSource).toContain("liveSummary={liveSummary}");
    expect(appSource).toContain("key={selectedMatchId}");
  });

  it("uses the Barlow summary styles", () => {
    expect(styles).toContain(".summary-card");
    expect(styles).toContain(".summary-highlights");
    expect(styles).toMatch(/\.summary-team \{[^}]*Barlow Condensed/);
    expect(styles).toMatch(/\.summary-runs \{[^}]*Barlow Condensed/);
  });
});

describe("A4 mergeSummaryList", () => {
  it("dedupes by match and innings with the live summary winning", () => {
    const first = summaryFixture();
    const second = summaryFixture({ id: "summary-2", innings: 2, teamCode: "DEL" });
    const liveSecond = summaryFixture({
      id: "summary-2-live",
      innings: 2,
      teamCode: "DEL",
      source: "llm"
    });
    const merged = mergeSummaryList([second, first], liveSecond, matchFixture());
    expect(merged.map((summary) => summary.innings)).toEqual([1, 2]);
    expect(merged).toHaveLength(2);
    expect(merged[1]).toBe(liveSecond);
    expect(merged[0]).toBe(first);
  });

  it("dedupes repeated API entries keeping the last one", () => {
    const stale = summaryFixture({ id: "stale" });
    const fresh = summaryFixture({ id: "fresh" });
    const merged = mergeSummaryList([stale, fresh], null, matchFixture());
    expect(merged).toHaveLength(1);
    expect(merged[0]).toBe(fresh);
  });

  it("sorts ascending across match numbers and innings", () => {
    const merged = mergeSummaryList(
      [
        summaryFixture({ matchNumber: 2, innings: 1 }),
        summaryFixture({ matchNumber: 1, innings: 2 }),
        summaryFixture({ matchNumber: 1, innings: 1 })
      ],
      null,
      matchFixture({ matchNumber: 2 })
    );
    expect(merged.map((summary) => `${summary.matchNumber}:${summary.innings}`)).toEqual([
      "1:1",
      "1:2",
      "2:1"
    ]);
  });

  it("accepts the previous match summary only at break or completed", () => {
    const previous = summaryFixture({ matchNumber: 1, innings: 2 });
    expect(
      mergeSummaryList([], previous, { matchNumber: 2, innings: 1, status: "completed" })
    ).toEqual([previous]);
    expect(
      mergeSummaryList([], previous, { matchNumber: 2, innings: 1, status: "innings_break" })
    ).toEqual([previous]);
    expect(
      mergeSummaryList([], previous, { matchNumber: 2, innings: 1, status: "live" })
    ).toEqual([]);
    expect(
      mergeSummaryList([], previous, { matchNumber: 2, innings: 2, status: "completed" })
    ).toEqual([]);
    expect(
      mergeSummaryList([], summaryFixture({ matchNumber: 3 }), matchFixture())
    ).toEqual([]);
  });

  it("tolerates empty and missing inputs", () => {
    expect(mergeSummaryList([], null, matchFixture())).toEqual([]);
    expect(mergeSummaryList(undefined, null, matchFixture())).toEqual([]);
    expect(mergeSummaryList(null, undefined, null)).toEqual([]);
    expect(mergeSummaryList([null, undefined], null, matchFixture())).toEqual([]);
  });
});
