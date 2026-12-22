import { describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import request from "supertest";
import MatchSwitcher from "../client/src/components/MatchSwitcher.jsx";
import PointsTable from "../client/src/components/PointsTable.jsx";
import { createApp } from "../server/src/app.js";

globalThis.React = React;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function read(rel) {
  return readFileSync(path.join(root, rel), "utf8");
}

function walk(rel) {
  const abs = path.join(root, rel);
  return readdirSync(abs, { withFileTypes: true }).flatMap((entry) => {
    const child = path.join(rel, entry.name);
    return entry.isDirectory() ? walk(child) : [child];
  });
}

const clientFiles = walk("client/src").filter((file) => /\.(jsx?|css)$/.test(file));
const clientSources = clientFiles.map((file) => ({ file, text: read(file) }));
const appSource = read("client/src/App.jsx");
const switcherSource = read("client/src/components/MatchSwitcher.jsx");
const pointsSource = read("client/src/components/PointsTable.jsx");
const styles = read("client/src/styles.css");

function entry(overrides = {}) {
  return {
    id: "demo",
    teams: [
      { code: "MUM", name: "Mumbai Meteors" },
      { code: "DEL", name: "Delhi Dynamos" }
    ],
    battingTeam: "MUM",
    score: { runs: 142, wickets: 3, overs: "15.2" },
    innings: 1,
    status: "live",
    paused: false,
    ...overrides
  };
}

const threeMatches = [
  entry(),
  entry({
    id: "match-2",
    teams: [
      { code: "BLR", name: "Bengaluru Bolts" },
      { code: "HYD", name: "Hyderabad Hawks" }
    ],
    battingTeam: "HYD",
    score: { runs: 88, wickets: 6, overs: "11.0" },
    innings: 2,
    paused: true
  }),
  entry({
    id: "match-3",
    teams: [
      { code: "KOL", name: "Kolkata Comets" },
      { code: "JAI", name: "Jaipur Jaguars" }
    ],
    battingTeam: "KOL",
    score: { runs: 201, wickets: 8, overs: "20.0" },
    innings: 2,
    status: "completed"
  })
];

describe("S12 no hardcoded demo match in client data paths", () => {
  it("never fetches a literal match id under /api/matches/", () => {
    for (const { file, text } of clientSources) {
      for (const match of text.matchAll(/\/api\/matches\/([^\s"'`]+)/g)) {
        expect(match[1], `${file} hardcodes match segment ${match[1]}`).toMatch(/^\$\{/);
      }
      expect(text, file).not.toMatch(/\/api\/matches\/demo\b/);
    }
  });

  it("only mentions the demo id as the initial selection and its label", () => {
    const allowed = [/useState\("demo"\)/, /match\.id === "demo" \? "Demo match, always live"/];
    for (const { file, text } of clientSources) {
      for (const line of text.split("\n")) {
        if (!line.includes('"demo"')) continue;
        expect(
          allowed.some((pattern) => pattern.test(line)),
          `${file}: unexpected demo reference: ${line.trim()}`
        ).toBe(true);
      }
    }
  });

  it("builds the socket URL from the selected match with since replay", () => {
    expect(appSource).toContain("/ws?matchId=${encodeURIComponent(matchId)}&since=${seenSeq()}");
    expect(appSource).toMatch(/lastSeqByMatch\.current\[matchId\]/);
    expect(appSource).not.toMatch(/matchId=demo/);
  });

  it("remounts per-match panels on selection change", () => {
    const remounts = appSource.match(/key=\{selectedMatchId\}/g) || [];
    expect(remounts.length).toBeGreaterThanOrEqual(3);
  });

  it("polls the match list and falls back when the selection vanishes", () => {
    expect(appSource).toContain('fetch("/api/matches")');
    expect(appSource).toMatch(/setInterval\(loadMatches, 5000\)/);
    expect(appSource).toMatch(/selectMatch\(data\.matches\[0\]\.id\)/);
  });
});

describe("S12 MatchSwitcher render", () => {
  it("renders one pressed button per match with score and state", () => {
    const html = renderToStaticMarkup(
      React.createElement(MatchSwitcher, {
        matches: threeMatches,
        selectedId: "match-2",
        onSelect: () => {}
      })
    );
    expect(html.match(/<button/g)).toHaveLength(3);
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(html.match(/aria-pressed="false"/g)).toHaveLength(2);
    expect(html).toContain('aria-label="Live matches"');
    expect(html).toContain("MUM v DEL");
    expect(html).toContain("MUM 142/3");
    expect(html).toContain("HYD 88/6");
    expect(html).toContain("LIVE");
    expect(html).toContain("PAUSED");
    expect(html).toContain("DONE");
    expect(html).toContain("Watching");
    expect(html).toContain("Bengaluru Bolts versus Hyderabad Hawks");
    expect(html).toContain("Currently watching.");
    expect(html).toMatch(/class="switcher-btn selected"[^>]*aria-pressed="true"/);
  });

  it("labels innings break and second innings", () => {
    const html = renderToStaticMarkup(
      React.createElement(MatchSwitcher, {
        matches: [
          entry({ status: "innings_break" }),
          entry({ id: "match-2", innings: 2 })
        ],
        selectedId: "demo",
        onSelect: () => {}
      })
    );
    expect(html).toContain("BREAK");
    expect(html).toContain("1st innings");
    expect(html).toContain("2nd innings");
  });

  it("is hidden at one or zero matches", () => {
    for (const matches of [[], [entry()], undefined]) {
      const html = renderToStaticMarkup(
        React.createElement(MatchSwitcher, { matches, selectedId: "demo", onSelect: () => {} })
      );
      expect(html).toBe("");
    }
    expect(switcherSource).toMatch(/if \(matches\.length <= 1\) return null;/);
  });

  it("calls onSelect with the clicked match id", () => {
    const onSelect = vi.fn();
    const tree = MatchSwitcher({ matches: threeMatches, selectedId: "demo", onSelect });
    const buttons = tree.props.children;
    expect(buttons).toHaveLength(3);
    expect(buttons.map((button) => button.props["aria-pressed"])).toEqual([true, false, false]);
    buttons[2].props.onClick();
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith("match-3");
    buttons[0].props.onClick();
    expect(onSelect).toHaveBeenLastCalledWith("demo");
  });

  it("is wired into App with the selected-match state", () => {
    expect(appSource).toContain(
      "<MatchSwitcher matches={matches} selectedId={selectedMatchId} onSelect={selectMatch} />"
    );
  });
});

describe("S12 PointsTable", () => {
  it("renders the loading state before data arrives", () => {
    const html = renderToStaticMarkup(React.createElement(PointsTable));
    expect(html).toContain('aria-label="Points table"');
    expect(html).toContain("<h2>Points table</h2>");
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain("Loading points table...");
  });

  it("loads the tournament table endpoint and polls with cleanup", () => {
    expect(pointsSource).toContain('fetch("/api/tournament/table")');
    expect(pointsSource).toMatch(/setInterval\(load, 20000\)/);
    expect(pointsSource).toMatch(/clearInterval\(timer\)/);
    expect(pointsSource).toMatch(/Array\.isArray\(data\.table\)/);
    expect(appSource).toContain("<PointsTable />");
  });

  it("has empty and error states and full row columns", () => {
    expect(pointsSource).toContain("No results yet. The table fills in as matches finish.");
    expect(pointsSource).toContain('role="alert"');
    for (const field of [
      "row.position",
      "row.teamCode",
      "row.teamName",
      "row.played",
      "row.won",
      "row.lost",
      "row.tied",
      "row.points",
      "formatNetRunRate(row.netRunRate)"
    ]) {
      expect(pointsSource, field).toContain(field);
    }
    expect(pointsSource).toContain('scope="col"');
    expect(pointsSource).toContain('scope="row"');
    expect(pointsSource).toContain("Tournament standings by points, then net run rate");
  });

  it("formats net run rate with an explicit sign", () => {
    const fnText = pointsSource.match(/function formatNetRunRate[\s\S]*?\n\}/)[0];
    const formatNetRunRate = new Function(`${fnText}; return formatNetRunRate;`)();
    expect(formatNetRunRate(0.5123)).toBe("+0.512");
    expect(formatNetRunRate(-0.25)).toBe("-0.250");
    expect(formatNetRunRate(0)).toBe("0.000");
    expect(formatNetRunRate("1.5")).toBe("+1.500");
    expect(formatNetRunRate(undefined)).toBe("0.000");
    expect(formatNetRunRate(-0.0004)).toBe("-0.000");
  });
});

describe("S12 self-hosted Barlow and Devanagari fonts", () => {
  const faces = [...styles.matchAll(/@font-face \{([^}]+)\}/g)].map((match) => match[1]);

  it("declares Barlow 400-700, Noto Sans Devanagari 400/600 and Barlow Condensed 700 from /fonts", () => {
    expect(faces).toHaveLength(7);
    const declared = faces.map((face) => ({
      family: face.match(/font-family: "([^"]+)"/)[1],
      weight: Number(face.match(/font-weight: (\d+)/)[1]),
      url: face.match(/url\("([^"]+)"\)/)[1],
      format: face.match(/format\("([^"]+)"\)/)[1],
      swap: /font-display: swap/.test(face),
      devanagariRange: /unicode-range: U\+0900-097F/.test(face)
    }));
    expect(declared).toEqual([
      { family: "Barlow", weight: 400, url: "/fonts/barlow-400.ttf", format: "truetype", swap: true, devanagariRange: false },
      { family: "Barlow", weight: 500, url: "/fonts/barlow-500.ttf", format: "truetype", swap: true, devanagariRange: false },
      { family: "Barlow", weight: 600, url: "/fonts/barlow-600.ttf", format: "truetype", swap: true, devanagariRange: false },
      { family: "Barlow", weight: 700, url: "/fonts/barlow-700.ttf", format: "truetype", swap: true, devanagariRange: false },
      { family: "Noto Sans Devanagari", weight: 400, url: "/fonts/noto-devanagari-400.woff2", format: "woff2", swap: true, devanagariRange: true },
      { family: "Noto Sans Devanagari", weight: 600, url: "/fonts/noto-devanagari-600.woff2", format: "woff2", swap: true, devanagariRange: true },
      { family: "Barlow Condensed", weight: 700, url: "/fonts/barlowcond-700.ttf", format: "truetype", swap: true, devanagariRange: false }
    ]);
    expect(styles).toMatch(/font-family: "Barlow", "Noto Sans Devanagari"/);
  });

  it("ships a real font file for every declared face, wOF2 for Devanagari and TTF for Barlow", () => {
    for (const face of faces) {
      const url = face.match(/url\("([^"]+)"\)/)[1];
      const file = path.join(root, "client/public", url);
      const bytes = readFileSync(file);
      expect(statSync(file).size, url).toBeGreaterThan(10000);
      if (url.endsWith(".woff2")) {
        expect(bytes.subarray(0, 4).toString("ascii"), url).toBe("wOF2");
      } else {
        expect(url, url).toMatch(/\.ttf$/);
        expect([...bytes.subarray(0, 4)], url).toEqual([0, 1, 0, 0]);
      }
    }
  });

  it("loads no external font or stylesheet origin", () => {
    expect(styles).not.toMatch(/url\(\s*["']?https?:/);
    expect(styles).not.toMatch(/@import/);
    const scanned = [
      ...clientSources.map(({ text }) => text),
      read("client/index.html"),
      read("client/vite.config.js"),
      ...walk("server/src")
        .filter((file) => file.endsWith(".js"))
        .map((file) => read(file))
    ].join("\n");
    expect(scanned).not.toMatch(/fonts\.googleapis\.com/);
    expect(scanned).not.toMatch(/fonts\.gstatic\.com/);
  });

  it("serves a CSP that only allows self-hosted fonts", async () => {
    const res = await request(createApp()).get("/api/health");
    expect(res.status).toBe(200);
    const csp = res.headers["content-security-policy"];
    expect(csp).toContain("font-src 'self'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toMatch(/googleapis|gstatic/);
  });
});
