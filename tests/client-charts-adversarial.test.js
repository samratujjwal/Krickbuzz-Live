import { describe, expect, it } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  ChartsCard,
  chartSummary,
  manhattanBars,
  niceCeil,
  wormScale,
  wormSeries
} from "../client/src/components/MatchCharts.jsx";
import { aggregateMatchStats } from "../server/src/services/match-stats.js";
import { TEAM_POOL } from "../server/src/engine/teams.js";

globalThis.React = React;

let seqCounter = 0;

function ball(innings, over, batRuns, opts = {}) {
  seqCounter += 1;
  const batting = TEAM_POOL[innings - 1];
  const bowling = TEAM_POOL[2 - innings];
  const extraRuns = opts.extraRuns || 0;
  return {
    matchId: "demo",
    seq: seqCounter,
    matchNumber: 1,
    innings,
    over,
    ballInOver: 1,
    legal: opts.legal !== false,
    runs: opts.runs !== undefined ? opts.runs : batRuns + extraRuns,
    batRuns,
    extraType: opts.extraType || "none",
    extraRuns,
    wicket: Boolean(opts.wicket),
    batter: batting.players[seqCounter % batting.players.length],
    bowler: bowling.players[0],
    commentary: "Seeded ball."
  };
}

function overBalls(innings, over, runs, wickets) {
  const balls = [];
  if (runs > 0) balls.push(ball(innings, over, runs));
  for (let index = 0; index < wickets; index += 1) {
    balls.push(ball(innings, over, 0, { wicket: true }));
  }
  if (balls.length === 0) balls.push(ball(innings, over, 0));
  return balls;
}

function statsFrom(balls, target = null, currentInnings = 1) {
  seqCounter = 0;
  const ordered = balls.map((entry, index) => ({ ...entry, seq: index + 1 }));
  return aggregateMatchStats({
    matchId: "demo",
    matchNumber: 1,
    status: "live",
    currentInnings,
    teams: [TEAM_POOL[0], TEAM_POOL[1]],
    firstInningsBattingIndex: 0,
    target,
    balls: ordered
  });
}

function render(stats, selectedInnings = 1) {
  return renderToStaticMarkup(
    React.createElement(ChartsCard, {
      stats,
      selectedInnings,
      onSelectInnings: () => {},
      loading: false,
      error: "",
      onRetry: () => {}
    })
  );
}

function count(html, needle) {
  return html.split(needle).length - 1;
}

function tableRows(html) {
  const body = html.match(/<tbody>(.*?)<\/tbody>/s);
  if (!body) return [];
  return [...body[1].matchAll(/<tr><th scope="row">(\d+)<\/th>(.*?)<\/tr>/g)].map((row) => [
    row[1],
    ...[...row[2].matchAll(/<td>([^<]*)<\/td>/g)].map((cell) => cell[1])
  ]);
}

function seededChase() {
  seqCounter = 0;
  return statsFrom(
    [
      ...overBalls(1, 1, 12, 1),
      ...overBalls(1, 2, 10, 0),
      ...overBalls(2, 1, 10, 1)
    ],
    23,
    2
  );
}

describe("charts adversarial innings shapes", () => {
  it("renders an all-out innings with ten wickets across overs", () => {
    seqCounter = 0;
    const plan = [[12, 2], [8, 2], [0, 2], [15, 2], [5, 1], [3, 1]];
    const balls = plan.flatMap(([runs, wickets], index) => overBalls(1, index + 1, runs, wickets));
    const stats = statsFrom(balls);
    expect(stats.innings[0].total).toMatchObject({ runs: 43, wickets: 10 });
    expect(stats.innings[0].manhattan.reduce((sum, entry) => sum + entry.wickets, 0)).toBe(10);
    const html = render(stats, 1);
    expect(count(html, 'class="chart-bar"')).toBe(6);
    expect(count(html, 'class="chart-wicket"')).toBe(6);
    expect(count(html, ">2W</text>")).toBe(4);
    expect(count(html, ">W</text>")).toBe(2);
    expect(count(html, 'class="chart-worm-wicket"')).toBe(6);
    expect(html).toContain("MUM 43/10");
    expect(html).toContain("over 3, 0 runs, 2 wickets");
  });

  it("renders a full 20-over innings with non-overlapping bars inside the plot", () => {
    seqCounter = 0;
    const balls = Array.from({ length: 20 }, (_, index) =>
      overBalls(1, index + 1, (index * 7) % 19, index % 5 === 4 ? 1 : 0)
    ).flat();
    const stats = statsFrom(balls);
    const { bars, plot } = manhattanBars(stats.innings[0].manhattan);
    expect(bars).toHaveLength(20);
    for (let index = 0; index < bars.length; index += 1) {
      expect(bars[index].x).toBeGreaterThanOrEqual(plot.left);
      expect(bars[index].x + bars[index].width).toBeLessThanOrEqual(plot.right + 0.01);
      expect(bars[index].y).toBeGreaterThanOrEqual(plot.top - 0.01);
      expect(bars[index].height).toBeLessThanOrEqual(plot.height + 0.01);
      if (index > 0) {
        expect(bars[index].x).toBeGreaterThanOrEqual(bars[index - 1].x + bars[index - 1].width - 0.01);
      }
    }
    const html = render(stats, 1);
    expect(count(html, 'class="chart-bar"')).toBe(20);
    expect(html).toContain(">20</text>");
    const total = stats.innings[0].total.runs;
    expect(stats.innings[0].manhattan.reduce((sum, entry) => sum + entry.runs, 0)).toBe(total);
    expect(stats.innings[0].worm.at(-1).runs).toBe(total);
  });

  it("scales a huge 36-run over proportionally against a small over", () => {
    const { bars, maxRuns, plot } = manhattanBars([
      { over: 1, runs: 36, wickets: 1 },
      { over: 2, runs: 6, wickets: 0 },
      { over: 3, runs: 0, wickets: 2 }
    ]);
    expect(maxRuns).toBe(40);
    expect(bars[0].height / bars[1].height).toBeCloseTo(6, 5);
    expect(bars[0].y).toBeGreaterThanOrEqual(plot.top);
    expect(bars[2].height).toBe(0);
    expect(niceCeil(36)).toBe(40);
    expect(niceCeil(31)).toBe(32);
    expect(niceCeil(60)).toBe(80);
  });

  it("keeps the value label inside the viewBox for an axis-max bar with a wicket", () => {
    seqCounter = 0;
    const stats = statsFrom([...overBalls(1, 1, 40, 1), ...overBalls(1, 2, 1, 0)]);
    const html = render(stats, 1);
    const value = html.match(/<text class="chart-value" x="([\d.]+)" y="([\d.]+)"/);
    const marker = html.match(/<circle class="chart-wicket" cx="([\d.]+)" cy="([\d.]+)" r="10">/);
    expect(value).not.toBeNull();
    expect(marker).not.toBeNull();
    expect(Number(marker[2]) - 10).toBeGreaterThanOrEqual(0);
    expect(Number(value[2])).toBeGreaterThanOrEqual(16);
  });

  it("draws the worm crossing the target when the chase passes it mid-over", () => {
    seqCounter = 0;
    const stats = statsFrom(
      [
        ...overBalls(1, 1, 18, 0),
        ...overBalls(1, 2, 12, 0),
        ...overBalls(2, 1, 20, 0),
        ...overBalls(2, 2, 15, 0)
      ],
      31,
      2
    );
    expect(stats.innings[1].total.runs).toBe(35);
    expect(wormScale(stats.innings).maxRuns).toBeGreaterThanOrEqual(35);
    const html = render(stats, 2);
    const targetLine = html.match(/<line class="chart-target" x1="[\d.]+" x2="[\d.]+" y1="([\d.]+)"/);
    const chasePath = html.match(/<path class="chart-line chart-line-2" d="([^"]+)"/);
    expect(targetLine).not.toBeNull();
    expect(chasePath).not.toBeNull();
    const lastPoint = chasePath[1].trim().split(" ").at(-1);
    const lastY = Number(lastPoint.split(",")[1]);
    expect(lastY).toBeLessThan(Number(targetLine[1]));
    expect(html).toContain("DEL 35");
    expect(html).toContain("Target 31");
    expect(html).toContain("chasing 31");
  });

  it("renders a single-ball worm with exactly two points", () => {
    seqCounter = 0;
    const stats = statsFrom([ball(1, 1, 4)]);
    const html = render(stats, 1);
    expect(count(html, 'class="chart-bar"')).toBe(1);
    const path = html.match(/<path class="chart-line chart-line-1" d="([^"]+)"/);
    expect(path).not.toBeNull();
    expect(path[1].trim().split(" ")).toHaveLength(2);
    expect(html).toContain("MUM 4");
    expect(tableRows(html)).toEqual([["1", "4", "-", "0", "-", "4", "-"]]);
  });

  it("renders empty both innings with no chart svg or table", () => {
    const stats = statsFrom([]);
    const html = render(stats, 1);
    expect(html).toContain("No overs bowled yet. Charts appear after the first ball.");
    expect(html).not.toContain("<svg");
    expect(html).not.toContain("<table");
    expect(count(html, "0/0")).toBe(2);
    expect(chartSummary(stats)).toBe("No overs bowled yet.");
  });

  it("handles innings two having balls while innings one is empty", () => {
    seqCounter = 0;
    const stats = statsFrom([...overBalls(2, 1, 9, 1)], 10, 2);
    const html = render(stats, 1);
    expect(html).toContain("Innings has not started yet.");
    expect(html).toContain('class="chart-line chart-line-2"');
    expect(html).toContain("DEL 9/1");
    const htmlSecond = render(stats, 2);
    expect(count(htmlSecond, 'class="chart-bar"')).toBe(1);
  });

  it("falls back to the first innings for a bogus selected innings", () => {
    const html = render(seededChase(), 99);
    expect(html).toContain("Mumbai Meteors (1st innings)");
    expect(count(html, 'aria-pressed="true"')).toBe(1);
    expect(count(html, 'aria-pressed="false"')).toBe(1);
  });

  it("keeps the target line and worm end inside the viewBox when target is reached exactly", () => {
    seqCounter = 0;
    const stats = statsFrom(
      [...overBalls(1, 1, 39, 0), ...overBalls(2, 1, 40, 0)],
      40,
      2
    );
    const html = render(stats, 2);
    const targetLine = html.match(/<line class="chart-target" x1="[\d.]+" x2="[\d.]+" y1="([\d.]+)"/);
    expect(targetLine).not.toBeNull();
    expect(Number(targetLine[1])).toBeGreaterThanOrEqual(0);
    expect(Number(targetLine[1])).toBeLessThanOrEqual(280);
    expect(html).toContain("DEL 40");
  });

  it("marks multi-wicket worm points from cumulative wickets", () => {
    const { points } = wormSeries(
      [
        { over: 0, runs: 0, wickets: 0 },
        { over: 1, runs: 10, wickets: 2 },
        { over: 2, runs: 18, wickets: 2 },
        { over: 3, runs: 25, wickets: 5 }
      ],
      { maxOver: 3, maxRuns: 25 }
    );
    expect(points.map((point) => point.wicketsFallen)).toEqual([0, 2, 0, 3]);
  });
});

describe("charts adversarial consistency and screen reader table", () => {
  it("keeps chart totals consistent with the score through extras", () => {
    seqCounter = 0;
    const stats = statsFrom(
      [
        ball(1, 1, 0, { extraType: "wide", extraRuns: 2, runs: 2, legal: false }),
        ball(1, 1, 4, { extraType: "noball", extraRuns: 1, runs: 5, legal: false }),
        ball(1, 1, 6),
        ball(1, 1, 0, { wicket: true }),
        ...overBalls(2, 1, 4, 0)
      ],
      14,
      2
    );
    const first = stats.innings[0];
    expect(first.total).toMatchObject({ runs: 13, wickets: 1 });
    expect(first.manhattan.reduce((sum, entry) => sum + entry.runs, 0)).toBe(first.total.runs);
    expect(first.manhattan.reduce((sum, entry) => sum + entry.wickets, 0)).toBe(first.total.wickets);
    expect(first.worm.at(-1).runs).toBe(first.total.runs);
    expect(first.worm.at(-1).wickets).toBe(first.total.wickets);
    const html = render(stats, 1);
    expect(count(html, "MUM 13/1")).toBeGreaterThanOrEqual(3);
    expect(chartSummary(stats)).toContain("MUM 13/1");
  });

  it("gives exact sr-only table rows including dashes for the shorter innings", () => {
    const html = render(seededChase(), 1);
    const headers = [...html.matchAll(/<th scope="col">([^<]*)<\/th>/g)].map((match) => match[1]);
    expect(headers).toEqual([
      "Over",
      "MUM runs in over",
      "DEL runs in over",
      "MUM wickets in over",
      "DEL wickets in over",
      "MUM cumulative runs",
      "DEL cumulative runs"
    ]);
    expect(tableRows(html)).toEqual([
      ["1", "12", "10", "1", "1", "12", "10"],
      ["2", "10", "-", "0", "-", "22", "-"]
    ]);
    expect(html).toContain('<table class="sr-only">');
  });

  it("pluralises wickets and omits value labels for zero-run overs in aria text", () => {
    seqCounter = 0;
    const stats = statsFrom([...overBalls(1, 1, 0, 2), ...overBalls(1, 2, 5, 0)]);
    const html = render(stats, 1);
    expect(html).toContain("over 1, 0 runs, 2 wickets");
    expect(html).toContain("over 2, 5 runs");
    expect(count(html, 'class="chart-value"')).toBe(1);
    expect(count(html, 'class="chart-wicket"')).toBe(1);
  });
});

describe("charts adversarial malformed payloads", () => {
  it("does not crash when the inactive innings manhattan is null", () => {
    const stats = seededChase();
    stats.innings[1].manhattan = null;
    let html = "";
    expect(() => {
      html = render(stats, 1);
    }).not.toThrow();
    expect(html).toContain("Manhattan");
  });

  it("does not crash when the active innings worm is null", () => {
    const stats = seededChase();
    stats.innings[0].worm = null;
    let html = "";
    expect(() => {
      html = render(stats, 1);
    }).not.toThrow();
    expect(html).toContain("Manhattan");
  });

  it("does not crash when an innings entry is missing team total manhattan and worm", () => {
    const stats = seededChase();
    stats.innings[1] = { innings: 2 };
    let html = "";
    expect(() => {
      html = render(stats, 1);
    }).not.toThrow();
    expect(html).toContain("Manhattan");
  });

  it("does not crash when stats innings is missing or not an array", () => {
    for (const stats of [{}, { innings: null }, { innings: "nope" }, { innings: [] }]) {
      expect(() => render(stats, 1)).not.toThrow();
      expect(render(stats, 1)).toContain("Stats");
    }
    expect(chartSummary({ innings: "nope" })).toBe("No overs bowled yet.");
  });

  it("keeps manhattan bars finite for non-array and null entries", () => {
    for (const input of [null, undefined, "nope", [null], [undefined]]) {
      let result;
      expect(() => {
        result = manhattanBars(input);
      }).not.toThrow();
      expect(Number.isFinite(result.maxRuns)).toBe(true);
      for (const bar of result.bars) {
        expect(Number.isFinite(bar.height)).toBe(true);
        expect(bar.height).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it("keeps manhattan bars inside the plot for negative and infinite runs", () => {
    for (const runs of [-6, Number.POSITIVE_INFINITY]) {
      const result = manhattanBars([{ over: 1, runs, wickets: 0 }]);
      expect(Number.isFinite(result.maxRuns)).toBe(true);
      expect(Number.isFinite(result.bars[0].height)).toBe(true);
      expect(result.bars[0].height).toBeGreaterThanOrEqual(0);
      expect(result.bars[0].y).toBeLessThanOrEqual(result.baselineY + 0.01);
      expect(result.bars[0].y).toBeGreaterThanOrEqual(result.plot.top - 0.01);
    }
  });

  it("keeps manhattan bars finite for string and NaN runs", () => {
    for (const runs of ["12", Number.NaN]) {
      const result = manhattanBars([{ over: 1, runs, wickets: 1 }]);
      expect(Number.isFinite(result.maxRuns)).toBe(true);
      expect(Number.isFinite(result.bars[0].height)).toBe(true);
      expect(result.bars[0].height).toBeGreaterThanOrEqual(0);
      expect(typeof result.bars[0].runs).toBe("number");
    }
  });

  it("keeps worm series finite for null and malformed entries", () => {
    expect(() => wormSeries([null], { maxOver: 1, maxRuns: 10 })).not.toThrow();
    const { points } = wormSeries([{ over: "x", runs: "y", wickets: null }], {});
    expect(Number.isFinite(points[0].x)).toBe(true);
    expect(Number.isFinite(points[0].y)).toBe(true);
  });

  it("keeps worm scale finite for null innings and null points", () => {
    let scale;
    expect(() => {
      scale = wormScale([null, { worm: [null] }, { worm: null, target: "x" }]);
    }).not.toThrow();
    expect(Number.isFinite(scale.maxOver)).toBe(true);
    expect(Number.isFinite(scale.maxRuns)).toBe(true);
  });

  it("keeps chart summary safe when team and total are missing", () => {
    let summary;
    expect(() => {
      summary = chartSummary({
        innings: [{ innings: 1, manhattan: [{ over: 1, runs: 4, wickets: 0 }] }]
      });
    }).not.toThrow();
    expect(typeof summary).toBe("string");
  });
});
