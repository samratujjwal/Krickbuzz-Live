import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import PlayerProfileSheet, { formChipText } from "../client/src/components/PlayerProfileSheet.jsx";
import TopPlayersCard from "../client/src/components/TopPlayersCard.jsx";

globalThis.React = React;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function read(rel) {
  return readFileSync(path.join(root, rel), "utf8");
}

const sheetSource = read("client/src/components/PlayerProfileSheet.jsx");
const topSource = read("client/src/components/TopPlayersCard.jsx");
const appSource = read("client/src/App.jsx");
const styles = read("client/src/styles.css");

function playerFixture(overrides = {}) {
  return {
    name: "Aarav Shah",
    teamCode: "MUM",
    teamName: "Mumbai Meteors",
    matches: 2,
    inningsBatted: 2,
    inningsBowled: 2,
    batting: {
      runs: 27,
      ballsFaced: 8,
      fours: 1,
      sixes: 3,
      dismissals: 1,
      notOuts: 1,
      strikeRate: 337.5,
      average: 27,
      highestScore: { runs: 14, notOut: true }
    },
    bowling: {
      wickets: 2,
      legalBalls: 6,
      overs: "1.0",
      runsConceded: 19,
      economy: 19,
      average: 9.5,
      strikeRate: 3
    },
    form: [
      {
        matchId: "demo",
        matchNumber: 2,
        innings: 2,
        batting: null,
        bowling: { wickets: 1, legalBalls: 2, overs: "0.2", runsConceded: 1, economy: 3 }
      },
      {
        matchId: "demo",
        matchNumber: 2,
        innings: 1,
        batting: {
          runs: 14,
          ballsFaced: 3,
          fours: 0,
          sixes: 2,
          dismissed: false,
          notOut: true,
          strikeRate: 466.67
        },
        bowling: null
      },
      {
        matchId: "demo",
        matchNumber: 1,
        innings: 1,
        batting: {
          runs: 13,
          ballsFaced: 5,
          fours: 1,
          sixes: 1,
          dismissed: true,
          notOut: false,
          strikeRate: 260
        },
        bowling: { wickets: 1, legalBalls: 4, overs: "0.4", runsConceded: 15, economy: 22.5 }
      }
    ],
    ...overrides
  };
}

function zeroPlayerFixture() {
  return playerFixture({
    name: "Om Prakash Yadav",
    teamCode: "JAI",
    teamName: "Jaipur Jaguars",
    matches: 0,
    inningsBatted: 0,
    inningsBowled: 0,
    batting: {
      runs: 0,
      ballsFaced: 0,
      fours: 0,
      sixes: 0,
      dismissals: 0,
      notOuts: 0,
      strikeRate: null,
      average: null,
      highestScore: null
    },
    bowling: {
      wickets: 0,
      legalBalls: 0,
      overs: "0.0",
      runsConceded: 0,
      economy: null,
      average: null,
      strikeRate: null
    },
    form: []
  });
}

function topFixture(overrides = {}) {
  return {
    topScorers: [
      {
        name: "Ishaan Rao",
        teamCode: "MUM",
        teamName: "Mumbai Meteors",
        matches: 1,
        runs: 30,
        ballsFaced: 15,
        fours: 0,
        sixes: 5,
        strikeRate: 200,
        average: null,
        notOuts: 1
      },
      {
        name: "Rohan Verma",
        teamCode: "MUM",
        teamName: "Mumbai Meteors",
        matches: 1,
        runs: 20,
        ballsFaced: 5,
        fours: 2,
        sixes: 2,
        strikeRate: 400,
        average: 20,
        notOuts: 0
      }
    ],
    topWicketTakers: [
      {
        name: "Lakshya Yadav",
        teamCode: "DEL",
        teamName: "Delhi Dynamos",
        matches: 1,
        wickets: 3,
        legalBalls: 6,
        overs: "1.0",
        runsConceded: 18,
        economy: 18,
        average: 6,
        strikeRate: 2
      },
      {
        name: "Veer Saxena",
        teamCode: "DEL",
        teamName: "Delhi Dynamos",
        matches: 1,
        wickets: 1,
        legalBalls: 15,
        overs: "2.3",
        runsConceded: 40,
        economy: 16,
        average: 40,
        strikeRate: 15
      }
    ],
    limit: 5,
    ...overrides
  };
}

function renderSheet(props) {
  return renderToStaticMarkup(React.createElement(PlayerProfileSheet, props));
}

function renderTop(props) {
  return renderToStaticMarkup(React.createElement(TopPlayersCard, props));
}

describe("A9 player profile sheet SSR", () => {
  it("renders the dialog, team, full stats grid and form chips", () => {
    const html = renderSheet({
      playerName: "Aarav Shah",
      onClose: () => {},
      initialPlayer: playerFixture()
    });
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-label="Aarav Shah profile"');
    expect(html).toContain("<h2>Aarav Shah</h2>");
    expect(html).toContain("Mumbai Meteors · MUM");
    expect(html).toContain('aria-label="Close Aarav Shah profile"');
    expect(html).toContain(">Close</button>");
    expect(html.match(/class="player-stat"/g)).toHaveLength(17);
    for (const label of [
      "Matches",
      "Innings batted",
      "Runs",
      "Balls faced",
      "Fours",
      "Sixes",
      "Strike rate",
      "Batting average",
      "Not outs",
      "Highest score",
      "Innings bowled",
      "Wickets",
      "Overs bowled",
      "Runs conceded",
      "Economy",
      "Bowling average",
      "Bowling strike rate"
    ]) {
      expect(html, label).toContain(`<dt>${label}</dt>`);
    }
    expect(html).toContain("<dd>27</dd>");
    expect(html).toContain("<dd>337.50</dd>");
    expect(html).toContain("<dd>27.00</dd>");
    expect(html).toContain("<dd>14*</dd>");
    expect(html).toContain("<dd>1.0</dd>");
    expect(html).toContain("<dd>19.00</dd>");
    expect(html).toContain("<dd>9.50</dd>");
    expect(html).toContain("<dd>3.00</dd>");
    expect(html).toContain("Recent form");
    expect(html.match(/class="player-form-chip"/g)).toHaveLength(3);
    expect(html).toContain("Match 2 · 2nd innings");
    expect(html).toContain("<strong>1/1 in 0.2 ov</strong>");
    expect(html).toContain("Match 2 · 1st innings");
    expect(html).toContain("<strong>14* off 3</strong>");
    expect(html).toContain("Match 1 · 1st innings");
    expect(html).toContain("<strong>13 off 5 · 1/15 in 0.4 ov</strong>");
    expect(html).not.toContain("Loading player profile");
    expect(html).not.toContain("No innings yet");
  });

  it("renders null rates and highest score as dashes with the empty-form note", () => {
    const html = renderSheet({
      playerName: "Om Prakash Yadav",
      onClose: () => {},
      initialPlayer: zeroPlayerFixture()
    });
    expect(html).toContain("<h2>Om Prakash Yadav</h2>");
    expect(html).toContain("Jaipur Jaguars · JAI");
    expect(html.match(/<dd>—<\/dd>/g)).toHaveLength(6);
    expect(html).toContain("<dd>0.0</dd>");
    expect(html).toContain("No innings yet. Stats fill in once this player bats or bowls.");
    expect(html).not.toContain("player-form-chip");
  });

  it("shows the loading state before profile data arrives", () => {
    const html = renderSheet({ playerName: "Aarav Shah", onClose: () => {} });
    expect(html).toContain('aria-label="Aarav Shah profile"');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain("Loading player profile...");
    expect(html).not.toContain("player-stats-grid");
    expect(html).not.toContain("Recent form");
  });

  it("renders nothing without a player name", () => {
    expect(renderSheet({ playerName: null, onClose: () => {} })).toBe("");
    expect(renderSheet({ playerName: "", onClose: () => {} })).toBe("");
    expect(renderSheet({ onClose: () => {} })).toBe("");
  });

  it("shows the empty state instead of another player profile", () => {
    const html = renderSheet({
      playerName: "Rohan Verma",
      onClose: () => {},
      initialPlayer: playerFixture()
    });
    expect(html).toContain("<h2>Rohan Verma</h2>");
    expect(html).toContain("No profile available for this player yet.");
    expect(html).not.toContain("Mumbai Meteors · MUM");
    expect(html).not.toContain("player-stats-grid");
  });

  it("formats form chip text for batting, bowling, both and neither", () => {
    expect(
      formChipText({
        batting: { runs: 14, ballsFaced: 3, notOut: true },
        bowling: null
      })
    ).toBe("14* off 3");
    expect(
      formChipText({
        batting: { runs: 13, ballsFaced: 5, notOut: false },
        bowling: null
      })
    ).toBe("13 off 5");
    expect(
      formChipText({
        batting: null,
        bowling: { wickets: 2, runsConceded: 19, overs: "1.0" }
      })
    ).toBe("2/19 in 1.0 ov");
    expect(
      formChipText({
        batting: { runs: 0, ballsFaced: 0, notOut: true },
        bowling: { wickets: 0, runsConceded: 1, overs: "0.0" }
      })
    ).toBe("0* off 0 · 0/1 in 0.0 ov");
    expect(formChipText({ batting: null, bowling: null })).toBe("");
  });

  it("wires fetch, error retry, escape close and focus handling", () => {
    expect(sheetSource).toContain("fetch(`/api/players/${encodeURIComponent(playerName)}`)");
    expect(sheetSource).toContain('role="alert"');
    expect(sheetSource).toContain('"player.loadError"');
    expect(sheetSource).toContain('t(lang, "common.tryAgain")');
    expect(sheetSource).toContain("setReloadKey");
    expect(sheetSource).toContain('event.key === "Escape"');
    expect(sheetSource).toContain('document.addEventListener("keydown", onKey)');
    expect(sheetSource).toContain('document.removeEventListener("keydown", onKey)');
    expect(sheetSource).toContain("closeRef.current?.focus()");
    expect(sheetSource).toContain("restoreFocusRef.current.focus()");
    expect(sheetSource).toContain("event.stopPropagation()");
  });
});

describe("A9 top players card SSR", () => {
  it("renders ranked scorer and wicket-taker rows as profile buttons", () => {
    const html = renderTop({ onSelectPlayer: () => {}, initialData: topFixture() });
    expect(html).toContain('aria-label="Top players"');
    expect(html).toContain("<h2>Top players</h2>");
    expect(html).toContain("Top scorers");
    expect(html).toContain("Top wicket-takers");
    expect(html.match(/class="top-player-row"/g)).toHaveLength(4);
    expect(html).toContain('aria-label="View Ishaan Rao profile"');
    expect(html).toContain('aria-label="View Rohan Verma profile"');
    expect(html).toContain('aria-label="View Lakshya Yadav profile"');
    expect(html).toContain('aria-label="View Veer Saxena profile"');
    expect(html.indexOf("Ishaan Rao")).toBeLessThan(html.indexOf("Rohan Verma"));
    expect(html.indexOf("Lakshya Yadav")).toBeLessThan(html.indexOf("Veer Saxena"));
    expect(html).toContain("30 runs");
    expect(html).toContain("SR 200.00");
    expect(html).toContain("20 runs");
    expect(html).toContain("SR 400.00");
    expect(html).toContain("3 wickets");
    expect(html).toContain("Econ 18.00");
    expect(html).toContain("1 wicket");
    expect(html).not.toContain("1 wickets");
    expect(html).toContain("Econ 16.00");
    expect(html).toContain('class="top-player-rank">1</span>');
    expect(html).toContain('class="top-player-rank">2</span>');
    expect(html).not.toContain("Loading top players");
    expect(html).not.toContain("No player stats yet");
  });

  it("shows the loading state before data arrives", () => {
    const html = renderTop({ onSelectPlayer: () => {} });
    expect(html).toContain('aria-label="Top players"');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain("Loading top players...");
    expect(html).not.toContain("top-player-row");
  });

  it("shows the empty state when both lists are empty", () => {
    const html = renderTop({
      onSelectPlayer: () => {},
      initialData: { topScorers: [], topWicketTakers: [], limit: 5 }
    });
    expect(html).toContain("No player stats yet. The lists update live as play unfolds.");
    expect(html).not.toContain("fill in as innings finish");
    expect(html).not.toContain("top-player-row");
    expect(html).not.toContain("Loading top players");
  });

  it("shows per-list empty notes when only one list has entries", () => {
    const scorersOnly = renderTop({
      onSelectPlayer: () => {},
      initialData: topFixture({ topWicketTakers: [] })
    });
    expect(scorersOnly).toContain("Top scorers");
    expect(scorersOnly).toContain("No wickets taken yet.");
    expect(scorersOnly).not.toContain("No runs scored yet.");
    const bowlersOnly = renderTop({
      onSelectPlayer: () => {},
      initialData: topFixture({ topScorers: [] })
    });
    expect(bowlersOnly).toContain("No runs scored yet.");
    expect(bowlersOnly).toContain("Top wicket-takers");
    expect(bowlersOnly).not.toContain("No wickets taken yet.");
  });

  it("wires the players endpoint, refresh interval and error state", () => {
    expect(topSource).toContain('fetch("/api/players?limit=5")');
    expect(topSource).toContain('"top.error"');
    expect(topSource).toContain('role="alert"');
    expect(topSource).toMatch(/setInterval\(load, 20000\)/);
    expect(topSource).toMatch(/clearInterval\(timer\)/);
    expect(topSource).toContain("onSelectPlayer?.(entry.name)");
  });
});

describe("A9 App wiring and touch targets", () => {
  it("makes striker, non-striker and bowler names profile buttons", () => {
    expect(appSource).toContain(
      'import PlayerProfileSheet from "./components/PlayerProfileSheet.jsx";'
    );
    expect(appSource).toContain('import TopPlayersCard from "./components/TopPlayersCard.jsx";');
    expect(appSource).toContain('aria-label={t(lang, "player.viewAria", { name: match.striker })}');
    expect(appSource).toContain("onClick={() => setSelectedPlayer(match.striker)}");
    expect(appSource).toContain('aria-label={t(lang, "player.viewAria", { name: match.nonStriker })}');
    expect(appSource).toContain("onClick={() => setSelectedPlayer(match.nonStriker)}");
    expect(appSource).toContain('aria-label={t(lang, "player.viewAria", { name: match.bowler })}');
    expect(appSource).toContain("onClick={() => setSelectedPlayer(match.bowler)}");
    expect(appSource.match(/className="player-link"/g)).toHaveLength(3);
    expect(appSource).toContain("<TopPlayersCard onSelectPlayer={setSelectedPlayer} lang={lang} />");
    expect(appSource).toContain("<PlayerProfileSheet");
    expect(appSource).toContain("key={selectedPlayer}");
    expect(appSource).toContain("playerName={selectedPlayer}");
    expect(appSource).toContain("onClose={() => setSelectedPlayer(null)}");
  });

  it("keeps 48px targets and Barlow stat numerals in styles", () => {
    expect(styles).toMatch(/\.player-link \{[^}]*min-height: 48px/);
    expect(styles).toMatch(/\.player-link \{[^}]*min-width: 48px/);
    expect(styles).toMatch(/\.top-player-row \{[^}]*min-height: 48px/);
    expect(styles).toMatch(/\.player-sheet-close \{[^}]*min-height: 48px/);
    expect(styles).toMatch(/\.player-retry-btn \{[^}]*min-height: 48px/);
    expect(styles).toContain(".player-stats-grid");
    expect(styles).toContain(".player-form-chip");
    expect(styles).toMatch(/\.player-stat dd \{[^}]*Barlow Condensed/);
    expect(styles).toMatch(/\.top-player-rank \{[^}]*Barlow Condensed/);
  });
});
