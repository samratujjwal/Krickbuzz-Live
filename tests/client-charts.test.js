import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import MatchCharts, {
  CHART_REFRESH_MS,
  ChartsCard,
  axisTicks,
  chartSummary,
  layoutWormLabels,
  manhattanBars,
  niceCeil,
  wormPath,
  wormScale,
  wormSeries
} from "../client/src/components/MatchCharts.jsx";
import { aggregateMatchStats } from "../server/src/services/match-stats.js";
import { TEAM_POOL } from "../server/src/engine/teams.js";

globalThis.React = React;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function read(rel) {
  return readFileSync(path.join(root, rel), "utf8");
}

function ball(seq, innings, over, batter, bowler, batRuns, opts = {}) {
  return {
    matchId: "demo",
    seq,
    matchNumber: 1,
    innings,
    over,
    ballInOver: 1,
    legal: true,
    runs: batRuns,
    batRuns,
    extraType: "none",
    extraRuns: 0,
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
    ball(3, 1, 1, "Rohan Verma", "Veer Saxena", 0, { wicket: true }),
    ball(4, 1, 1, "Ishaan Rao", "Veer Saxena", 2),
    ball(5, 1, 2, "Aarav Shah", "Veer Saxena", 1),
    ball(6, 1, 2, "Ishaan Rao", "Veer Saxena", 0),
    ball(7, 1, 2, "Aarav Shah", "Veer Saxena", 6),
    ball(8, 1, 2, "Ishaan Rao", "Veer Saxena", 1),
    ball(9, 1, 2, "Aarav Shah", "Veer Saxena", 1),
    ball(10, 1, 2, "Ishaan Rao", "Veer Saxena", 1),
    ball(11, 2, 1, "Kabir Singh", "Yash Thakur", 4),
    ball(12, 2, 1, "Arjun Malhotra", "Yash Thakur", 0, { wicket: true }),
    ball(13, 2, 1, "Reyansh Gupta", "Yash Thakur", 6)
  ]
});

function renderCard(overrides = {}) {
  return renderToStaticMarkup(
    React.createElement(ChartsCard, {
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

describe("chart mapping helpers", () => {
  it("computes nice axis ceilings and ticks", () => {
    expect(niceCeil(0)).toBe(8);
    expect(niceCeil(8)).toBe(8);
    expect(niceCeil(12)).toBe(12);
    expect(niceCeil(22)).toBe(24);
    expect(niceCeil(100)).toBe(100);
    expect(niceCeil(187)).toBe(200);
    expect(axisTicks(20)).toEqual([0, 5, 10, 15, 20]);
  });

  it("maps manhattan runs to proportional bar heights", () => {
    const { bars, maxRuns, baselineY } = manhattanBars([
      { over: 1, runs: 12, wickets: 1 },
      { over: 2, runs: 6, wickets: 0 },
      { over: 3, runs: 0, wickets: 2 }
    ]);
    expect(maxRuns).toBe(12);
    expect(bars[0].height).toBeCloseTo(bars[1].height * 2, 5);
    expect(bars[2].height).toBe(0);
    expect(bars[2].y).toBe(baselineY);
    expect(bars[0].y + bars[0].height).toBe(baselineY);
    expect(bars[0].wickets).toBe(1);
    expect(bars[1].x).toBeGreaterThan(bars[0].x);
  });

  it("handles empty and single-over manhattan data", () => {
    expect(manhattanBars([]).bars).toEqual([]);
    expect(manhattanBars(null).bars).toEqual([]);
    const single = manhattanBars([{ over: 1, runs: 9, wickets: 0 }]);
    expect(single.bars).toHaveLength(1);
    expect(single.bars[0].width).toBeLessThanOrEqual(36);
    expect(single.bars[0].height).toBeGreaterThan(0);
    expect(single.bars[0].centerX).toBeGreaterThan(single.plot.left);
    expect(single.bars[0].centerX).toBeLessThan(single.plot.right);
  });

  it("maps worm cumulative runs to rising points and a path", () => {
    const { points, path, baselineY } = wormSeries(
      [
        { over: 0, runs: 0, wickets: 0 },
        { over: 1, runs: 12, wickets: 1 },
        { over: 2, runs: 22, wickets: 1 }
      ],
      { maxOver: 2, maxRuns: 25 }
    );
    expect(points[0].y).toBe(baselineY);
    expect(points[1].x).toBeGreaterThan(points[0].x);
    expect(points[2].y).toBeLessThan(points[1].y);
    expect(points[1].wicketsFallen).toBe(1);
    expect(points[2].wicketsFallen).toBe(0);
    expect(path.startsWith("M")).toBe(true);
    expect(path).toContain("L");
    expect(wormPath([])).toBe("");
    expect(wormSeries([], { maxOver: 1, maxRuns: 10 }).points).toEqual([]);
  });

  it("scales the worm to cover both innings and the target", () => {
    const scale = wormScale(seededStats.innings);
    expect(scale.maxOver).toBe(2);
    expect(scale.maxRuns).toBeGreaterThanOrEqual(33);
    expect(chartSummary(seededStats)).toContain("MUM 22/1");
    expect(chartSummary(seededStats)).toContain("DEL 10/1");
    expect(chartSummary(seededStats)).toContain("chasing 33");
    expect(chartSummary(null)).toBe("No overs bowled yet.");
  });
});

describe("ChartsCard SSR", () => {
  it("renders manhattan bars, wicket markers, worm lines and target", () => {
    const html = renderCard();
    expect(html).toContain("Stats");
    expect(html).toContain("Manhattan");
    expect(html).toContain("Worm");
    expect(html).toContain('class="chart-bar"');
    expect(html).toContain('class="chart-wicket"');
    expect(html).toContain(">W</text>");
    expect(html).toContain('class="chart-line chart-line-1"');
    expect(html).toContain('class="chart-line chart-line-2"');
    expect(html).toContain('class="chart-target"');
    expect(html).toContain("Target 33");
    expect(html).toContain("MUM 22/1");
    expect(html).toContain("DEL 10/1");
    expect(html).toContain('aria-pressed="true"');
  });

  it("gives screen readers an aria summary and a data table", () => {
    const html = renderCard();
    expect(html).toContain('role="img"');
    expect(html).toContain("Manhattan chart, Mumbai Meteors 1st innings");
    expect(html).toContain("over 1, 12 runs, 1 wicket");
    expect(html).toContain("Worm chart, cumulative runs by over.");
    expect(html).toContain("Runs and wickets per over, both innings");
    expect(html).toContain("MUM cumulative runs");
    expect(html).toContain("DEL cumulative runs");
  });

  it("switches the manhattan innings", () => {
    const html = renderCard({ selectedInnings: 2 });
    expect(html).toContain("Delhi Dynamos (2nd innings)");
    expect(html).toContain("over 1, 10 runs, 1 wicket");
  });

  it("renders empty innings and no-balls states honestly", () => {
    const emptyStats = aggregateMatchStats({
      matchId: "demo",
      matchNumber: 1,
      status: "live",
      currentInnings: 1,
      teams: [TEAM_POOL[0], TEAM_POOL[1]],
      firstInningsBattingIndex: 0,
      target: null,
      balls: []
    });
    expect(renderCard({ stats: emptyStats })).toContain(
      "No overs bowled yet. Charts appear after the first ball."
    );
    const firstOnly = aggregateMatchStats({
      matchId: "demo",
      matchNumber: 1,
      status: "live",
      currentInnings: 1,
      teams: [TEAM_POOL[0], TEAM_POOL[1]],
      firstInningsBattingIndex: 0,
      target: null,
      balls: [ball(1, 1, 1, "Aarav Shah", "Veer Saxena", 4)]
    });
    const html = renderCard({ stats: firstOnly, selectedInnings: 2 });
    expect(html).toContain("Second innings has not started yet.");
    expect(html).toContain('class="chart-line chart-line-1"');
    expect(html).not.toContain("Target");
  });

  it("renders loading, error and stale states", () => {
    const loading = renderCard({ stats: null, loading: true });
    expect(loading).toContain("Loading charts...");
    expect(loading).toContain('aria-busy="true"');
    const failed = renderCard({
      stats: null,
      loading: false,
      error: "Charts could not load. They will retry as balls arrive."
    });
    expect(failed).toContain('role="alert"');
    expect(failed).toContain("Retry");
    const stale = renderCard({ error: "Charts could not load. They will retry as balls arrive." });
    expect(stale).toContain("charts-stale");
    expect(stale).toContain('class="chart-bar"');
  });
});

describe("MatchCharts wiring", () => {
  it("is mounted as a stacked card in App with live balls", () => {
    const appSource = read("client/src/App.jsx");
    expect(appSource).toContain('import MatchCharts from "./components/MatchCharts.jsx"');
    expect(appSource).toContain("<MatchCharts");
    expect(appSource).toContain("matchId={selectedMatchId}");
    expect(appSource).toContain("balls={balls}");
    expect(typeof MatchCharts).toBe("function");
  });

  it("fetches stats for the selected match and throttles ball refresh", () => {
    const source = read("client/src/components/MatchCharts.jsx");
    expect(source).toContain("fetch(`/api/matches/${matchId}/stats`)");
    expect(CHART_REFRESH_MS).toBeGreaterThanOrEqual(3000);
    expect(source).toContain("latestSeq");
    expect(source).toContain("setTimeout(load, wait)");
  });

  it("uses hand-rolled SVG with token colours and no chart library", () => {
    const source = read("client/src/components/MatchCharts.jsx");
    expect(source).toContain("<svg");
    expect(source).not.toMatch(/from "(recharts|chart\.js|d3|victory|echarts)"/);
    const styles = read("client/src/styles.css");
    expect(styles).toContain(".chart-bar { fill: var(--chart-pitch); }");
    expect(styles).toContain(".chart-wicket { fill: var(--live); }");
    expect(styles).toContain(".chart-line-2 { stroke: var(--chart-amber);");
    expect(styles).toContain('font-family: "Barlow Condensed", sans-serif; font-variant-numeric: tabular-nums;');
    expect(styles).toContain("prefers-reduced-motion: reduce");
    expect(source).not.toContain("animation");
  });
});

describe("chart label and overflow regressions", () => {
  function labelBox(label) {
    const width = String(label.text).length * 10 + 6;
    const left = label.anchor === "end" ? label.x - width : label.anchor === "middle" ? label.x - width / 2 : label.x;
    return { left, right: left + width, top: label.y - 14, bottom: label.y + 4 };
  }

  function expectNoOverlap(labels) {
    for (let i = 0; i < labels.length; i += 1) {
      for (let j = i + 1; j < labels.length; j += 1) {
        const a = labelBox(labels[i]);
        const b = labelBox(labels[j]);
        const overlap = a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
        expect(overlap, `${labels[i].text} vs ${labels[j].text}`).toBe(false);
      }
    }
  }

  it("separates worm end labels from each other and the fixed target in a close chase", () => {
    const placed = layoutWormLabels(
      [
        { key: "target", text: "145", x: 594, y: 100, anchor: "start", fixed: true },
        { key: "end-1", text: "MUM 144", x: 580, y: 101, anchor: "end" },
        { key: "end-2", text: "DEL 145", x: 580, y: 99, anchor: "end" }
      ],
      { minY: 14, maxY: 234 }
    );
    expect(placed.find((label) => label.key === "target").y).toBe(100);
    expectNoOverlap(placed);
  });

  it("moves a mid-chase end label that would run into the target label", () => {
    const placed = layoutWormLabels(
      [
        { key: "target", text: "145", x: 594, y: 100, anchor: "start", fixed: true },
        { key: "end-2", text: "DEL 144", x: 540, y: 102, anchor: "start" }
      ],
      { minY: 14, maxY: 234 }
    );
    expect(placed.find((label) => label.key === "target").y).toBe(100);
    expectNoOverlap(placed);
  });

  it("renders a finished one-run chase with no overlapping worm labels", () => {
    const wormTo = (total) =>
      Array.from({ length: 21 }, (_, over) => ({
        over,
        runs: Math.round((total / 20) * over),
        wickets: 0
      }));
    const stats = {
      innings: [
        {
          innings: 1,
          battingTeam: { code: "MUM", name: "Mumbai Meteors" },
          total: { runs: 144, wickets: 6, overs: "20.0" },
          target: null,
          manhattan: Array.from({ length: 20 }, (_, index) => ({ over: index + 1, runs: 7, wickets: 0 })),
          worm: wormTo(144)
        },
        {
          innings: 2,
          battingTeam: { code: "DEL", name: "Delhi Dynamos" },
          total: { runs: 145, wickets: 5, overs: "20.0" },
          target: 145,
          manhattan: Array.from({ length: 20 }, (_, index) => ({ over: index + 1, runs: 7, wickets: 0 })),
          worm: wormTo(145)
        }
      ]
    };
    const html = renderCard({ stats, selectedInnings: 2 });
    const labels = [...html.matchAll(/<text class="(chart-(?:end|target)-label[^"]*)" x="([\d.]+)" y="([\d.]+)" text-anchor="(\w+)">([^<]*)<\/text>/g)].map(
      (match) => ({ text: match[5], x: Number(match[2]), y: Number(match[3]), anchor: match[4] })
    );
    expect(labels.map((label) => label.text).sort()).toEqual(["145", "DEL 145", "MUM 144"]);
    expectNoOverlap(labels);
    const target = labels.find((label) => label.text === "145");
    for (const end of labels.filter((label) => label.text !== "145")) {
      expect(labelBox(end).right).toBeLessThan(target.x);
    }
  });

  it("keeps the screen-reader data table inside a clipped sr-only wrapper", () => {
    const html = renderCard();
    expect(html).toContain('<div class="sr-only"><table class="sr-only">');
    expect(html).toContain("Runs and wickets per over, both innings");
    const styles = read("client/src/styles.css");
    const srOnly = styles.match(/\.sr-only \{[^}]*\}/)[0];
    expect(srOnly).toContain("left: 0");
    expect(srOnly).toContain("clip-path: inset(50%)");
    expect(srOnly).toContain("overflow: hidden");
    expect(styles).toContain(".charts-card table.sr-only { table-layout: fixed; }");
  });

  it("keeps the Over axis title clear of the x-axis labels on both charts", () => {
    const html = renderCard();
    const texts = [...html.matchAll(/<text class="([^"]*)" x="([\d.]+)" y="([\d.]+)"[^>]*>([^<]*)<\/text>/g)].map(
      (match) => ({ cls: match[1], x: Number(match[2]), y: Number(match[3]), text: match[4] })
    );
    let lastXLabelY = null;
    let titles = 0;
    for (const entry of texts) {
      if (entry.cls === "chart-axis" && entry.x > 44) lastXLabelY = entry.y;
      if (entry.cls.includes("chart-axis-title")) {
        titles += 1;
        expect(entry.text).toBe("Over");
        expect(lastXLabelY).not.toBeNull();
        expect(entry.y - lastXLabelY).toBeGreaterThanOrEqual(18);
      }
    }
    expect(titles).toBe(2);
  });
});
