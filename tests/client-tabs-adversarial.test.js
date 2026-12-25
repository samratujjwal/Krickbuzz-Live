import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import TabBar, {
  TABS,
  isTabId,
  nextTabId,
  parseTabHash,
  tabHash
} from "../client/src/components/TabBar.jsx";
import PredictCard from "../client/src/components/PredictCard.jsx";
import ChatPanel from "../client/src/components/ChatPanel.jsx";

globalThis.React = React;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const appSource = readFileSync(path.join(root, "client/src/App.jsx"), "utf8");
const tabBarSource = readFileSync(path.join(root, "client/src/components/TabBar.jsx"), "utf8");
const styles = readFileSync(path.join(root, "client/src/styles.css"), "utf8");

function renderBar(activeTab) {
  return renderToStaticMarkup(
    React.createElement(TabBar, { activeTab, onSelect: () => {} })
  );
}

function count(source, needle) {
  return source.split(needle).length - 1;
}

function panelSlices() {
  const ids = TABS.map((tab) => tab.id);
  return ids.map((id, index) => {
    const start = appSource.indexOf(`id="panel-${id}"`);
    const end = index + 1 < ids.length
      ? appSource.indexOf(`id="panel-${ids[index + 1]}"`)
      : appSource.length;
    return { id, start, end, slice: appSource.slice(start, end) };
  });
}

describe("tabs adversarial hash parsing", () => {
  it("falls back to live for malformed hashes and parses case-insensitively", () => {
    const cases = [
      ["#", "live"],
      ["", "live"],
      ["#LIVE", "live"],
      ["#SCORECARD", "scorecard"],
      ["#Stats", "stats"],
      ["#scorecard/extra", "live"],
      ["#/scorecard", "scorecard"],
      ["#//scorecard", "live"],
      ["##scorecard", "live"],
      ["#scorecard?tab=1", "live"],
      ["#scorecard ", "scorecard"],
      ["# chat", "chat"],
      [" #chat", "live"],
      ["#predict-now", "live"],
      ["#live2", "live"],
      [null, "live"],
      [undefined, "live"],
      [42, "live"],
      [{}, "live"],
      [[], "live"],
      [true, "live"]
    ];
    for (const [hash, expected] of cases) {
      expect(parseTabHash(hash)).toBe(expected);
    }
  });

  it("round-trips every tab through tabHash and canonicalises case", () => {
    for (const tab of TABS) {
      expect(tabHash(tab.id)).toBe(`#${tab.id}`);
      expect(parseTabHash(tabHash(tab.id))).toBe(tab.id);
      expect(isTabId(tab.id)).toBe(true);
    }
    expect(tabHash(parseTabHash("#SCORECARD"))).toBe("#scorecard");
    expect(tabHash("SCORECARD")).toBe("#live");
    expect(tabHash(null)).toBe("#live");
    expect(tabHash(undefined)).toBe("#live");
    expect(isTabId("SCORECARD")).toBe(false);
    expect(isTabId(null)).toBe(false);
  });
});

describe("tabs adversarial keyboard navigation", () => {
  it("wraps a full ArrowRight cycle and a full ArrowLeft cycle", () => {
    let current = "live";
    const rightCycle = [];
    for (let index = 0; index < 5; index += 1) {
      current = nextTabId(current, "ArrowRight");
      rightCycle.push(current);
    }
    expect(rightCycle).toEqual(["scorecard", "stats", "predict", "chat", "live"]);
    const leftCycle = [];
    for (let index = 0; index < 5; index += 1) {
      current = nextTabId(current, "ArrowLeft");
      leftCycle.push(current);
    }
    expect(leftCycle).toEqual(["chat", "predict", "stats", "scorecard", "live"]);
  });

  it("keeps Home and End idempotent at the ends and ignores other keys", () => {
    expect(nextTabId("live", "Home")).toBe("live");
    expect(nextTabId("chat", "End")).toBe("chat");
    expect(nextTabId("stats", "Home")).toBe("live");
    expect(nextTabId("stats", "End")).toBe("chat");
    for (const key of ["Tab", "Enter", " ", "ArrowDown", "ArrowUp", "PageDown", "PageUp", "a", "", "arrowright"]) {
      expect(nextTabId("live", key)).toBeNull();
    }
    expect(nextTabId("bogus", "Home")).toBeNull();
    expect(nextTabId("bogus", "End")).toBeNull();
    expect(nextTabId(null, "ArrowRight")).toBeNull();
    expect(nextTabId(undefined, "ArrowLeft")).toBeNull();
  });
});

describe("tabs adversarial aria pairing", () => {
  it("pairs every tab with exactly one panel and back for every active tab", () => {
    const panelMatches = [
      ...appSource.matchAll(/id="panel-([a-z]+)"\s+aria-labelledby="tab-([a-z]+)"\s+hidden=\{activeTab !== "([a-z]+)"\}/g)
    ].map((match) => ({ panel: match[1], labelledBy: match[2], hiddenWhenNot: match[3] }));
    expect(panelMatches).toHaveLength(5);
    expect(new Set(panelMatches.map((entry) => entry.panel)).size).toBe(5);
    for (const entry of panelMatches) {
      expect(entry.labelledBy).toBe(entry.panel);
      expect(entry.hiddenWhenNot).toBe(entry.panel);
    }
    expect(count(appSource, 'role="tabpanel"')).toBe(5);
    for (const tab of TABS) {
      const html = renderBar(tab.id);
      const buttons = [...html.matchAll(/<button[^>]*id="tab-([a-z]+)"[^>]*>/g)];
      expect(buttons.map((match) => match[1])).toEqual(TABS.map((entry) => entry.id));
      for (const button of buttons) {
        expect(button[0]).toContain(`aria-controls="panel-${button[1]}"`);
        expect(button[0]).toContain('role="tab"');
      }
      expect(count(html, 'aria-selected="true"')).toBe(1);
      expect(count(html, 'tabindex="0"')).toBe(1);
      expect(count(html, 'tabindex="-1"')).toBe(4);
      const selected = html.match(/<button[^>]*aria-selected="true"[^>]*>/);
      expect(selected[0]).toContain(`id="tab-${tab.id}"`);
      expect(selected[0]).toContain('tabindex="0"');
    }
  });

  it("keeps exactly one tab keyboard-reachable for an invalid active tab", () => {
    for (const invalid of ["bogus", "", null, undefined]) {
      const html = renderBar(invalid);
      expect(count(html, 'tabindex="0"')).toBe(1);
    }
  });
});

describe("tabs adversarial mounted-not-unmounted structure", () => {
  it("uses activeTab only for the tab bar prop and hidden attributes", () => {
    expect(count(appSource, "activeTab")).toBe(8);
    expect(appSource).not.toContain("activeTab ===");
    expect(appSource).not.toMatch(/key=\{[^}]*activeTab/);
    expect(appSource).toContain("const [activeTab, setActiveTab] = useState");
    expect(appSource).toContain("<TabBar activeTab={activeTab} onSelect={selectTab} lang={lang} />");
    for (const tab of TABS) {
      expect(appSource).toContain(`hidden={activeTab !== "${tab.id}"}`);
    }
    const selectTab = appSource.match(/function selectTab\(tabId\) \{([\s\S]*?)\n  \}/);
    expect(selectTab).not.toBeNull();
    expect(selectTab[1]).toContain("setActiveTab(tabId)");
    expect(selectTab[1]).toContain("window.history.pushState");
    expect(selectTab[1]).not.toContain("setMatch");
    expect(selectTab[1]).not.toContain("setBalls");
    expect(selectTab[1]).not.toContain("WebSocket");
  });

  it("renders the expected component inside every panel slice", () => {
    const expected = {
      live: ['t(lang, "feed.title")', 'className="grid"'],
      scorecard: ["<ScorecardView"],
      stats: ["<MatchCharts"],
      predict: ["<PredictCard"],
      chat: ["<ChatPanel", 't(lang, "chat.cardTitle")']
    };
    for (const panel of panelSlices()) {
      expect(panel.start).toBeGreaterThan(-1);
      expect(panel.end).toBeGreaterThan(panel.start);
      for (const needle of expected[panel.id]) {
        expect(panel.slice).toContain(needle);
      }
      expect(panel.slice).not.toContain("scorebug-strip");
      expect(panel.slice).not.toContain("<TabBar");
    }
    expect(styles).toContain(".tab-panel[hidden] { display: none; }");
  });

  it("mounts PredictCard ChatPanel ScorecardView MatchCharts and TabBar exactly once", () => {
    expect(count(appSource, "<PredictCard")).toBe(1);
    expect(count(appSource, "<ChatPanel")).toBe(1);
    expect(count(appSource, "<ScorecardView")).toBe(1);
    expect(count(appSource, "<MatchCharts")).toBe(1);
    expect(count(appSource, "<TabBar")).toBe(1);
    expect(count(appSource, 'className="scorebug-strip"')).toBe(1);
  });

  it("keeps the scorebug strip and tab bar outside and before every panel", () => {
    const stripIndex = appSource.indexOf('className="scorebug-strip"');
    const tabBarIndex = appSource.indexOf("<TabBar");
    const firstPanelIndex = appSource.indexOf('id="panel-live"');
    expect(stripIndex).toBeGreaterThan(-1);
    expect(tabBarIndex).toBeGreaterThan(stripIndex);
    expect(firstPanelIndex).toBeGreaterThan(tabBarIndex);
    const stripSlice = appSource.slice(stripIndex, tabBarIndex);
    expect(stripSlice).toContain("strip-score");
    expect(stripSlice).toContain("strip-overs");
    expect(stripSlice).toContain('t(lang, "score.crr"');
    expect(stripSlice).toContain('aria-label={t(lang, "score.thisOverAria")}');
    expect(stripSlice).toContain('aria-label={t(lang, "score.aria")}');
    expect(stripSlice).not.toContain("hidden");
    const beforeStrip = appSource.slice(Math.max(0, stripIndex - 200), stripIndex);
    expect(beforeStrip).not.toContain("hidden");
  });
});

describe("tabs adversarial guest flow", () => {
  it("shows all five tabs to a guest with no user gating in the shell", () => {
    const html = renderBar("live");
    for (const label of ["Live", "Scorecard", "Stats", "Predict", "Chat"]) {
      expect(html).toContain(`>${label}</span>`);
    }
    expect(tabBarSource).not.toContain("user");
    expect(appSource).not.toMatch(/user\s*&&\s*\(?\s*<TabBar/);
    expect(appSource).not.toMatch(/!user\s*&&[^<]*panel-/);
    for (const panel of panelSlices()) {
      expect(panel.slice).not.toMatch(/\{user && \(/);
    }
  });

  it("renders guest predict and chat panels with sign-in prompts instead of hiding them", () => {
    const predictHtml = renderToStaticMarkup(
      React.createElement(PredictCard, {
        match: { matchNumber: 1, innings: 1, status: "live", score: { legalBalls: 0 } },
        user: null,
        token: "",
        leaderboard: [],
        myPrediction: null,
        onPredict: () => {},
        currentOverRuns: 0,
        busy: false,
        message: "",
        captainState: null,
        onPickCaptain: null,
        onRetryCaptain: null,
        captainBusy: false,
        captainMessage: ""
      })
    );
    expect(predictHtml).toContain("Predict over 1");
    expect(predictHtml).toContain("Sign in to lock your prediction.");
    const chatHtml = renderToStaticMarkup(
      React.createElement(ChatPanel, {
        matchId: "demo",
        user: null,
        token: "",
        liveMessages: [],
        onSignIn: () => {}
      })
    );
    expect(chatHtml).toContain("Sign in to join the chat");
    expect(chatHtml).toContain(">Sign in</button>");
  });
});
