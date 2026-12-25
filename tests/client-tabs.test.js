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

globalThis.React = React;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function read(rel) {
  return readFileSync(path.join(root, rel), "utf8");
}

function renderBar(activeTab) {
  return renderToStaticMarkup(
    React.createElement(TabBar, { activeTab, onSelect: () => {} })
  );
}

describe("tab hash helpers", () => {
  it("parses deep-link hashes and falls back to live", () => {
    expect(parseTabHash("#scorecard")).toBe("scorecard");
    expect(parseTabHash("#stats")).toBe("stats");
    expect(parseTabHash("#predict")).toBe("predict");
    expect(parseTabHash("#chat")).toBe("chat");
    expect(parseTabHash("#live")).toBe("live");
    expect(parseTabHash("")).toBe("live");
    expect(parseTabHash("#")).toBe("live");
    expect(parseTabHash("#nonsense")).toBe("live");
    expect(parseTabHash(null)).toBe("live");
    expect(parseTabHash(undefined)).toBe("live");
    expect(tabHash("scorecard")).toBe("#scorecard");
    expect(tabHash("bogus")).toBe("#live");
    expect(isTabId("chat")).toBe(true);
    expect(isTabId("bogus")).toBe(false);
  });

  it("moves with arrow, Home and End keys and wraps around", () => {
    expect(nextTabId("live", "ArrowRight")).toBe("scorecard");
    expect(nextTabId("chat", "ArrowRight")).toBe("live");
    expect(nextTabId("live", "ArrowLeft")).toBe("chat");
    expect(nextTabId("stats", "ArrowLeft")).toBe("scorecard");
    expect(nextTabId("chat", "Home")).toBe("live");
    expect(nextTabId("live", "End")).toBe("chat");
    expect(nextTabId("live", "Enter")).toBeNull();
    expect(nextTabId("bogus", "ArrowRight")).toBeNull();
  });
});

describe("TabBar SSR", () => {
  it("renders all five tabs with selected state and roving tabindex", () => {
    const html = renderBar("scorecard");
    expect(TABS.map((tab) => tab.id)).toEqual(["live", "scorecard", "stats", "predict", "chat"]);
    for (const label of ["Live", "Scorecard", "Stats", "Predict", "Chat"]) {
      expect(html).toContain(`>${label}</span>`);
    }
    expect(html).toContain('role="tablist"');
    expect(html).toContain('aria-label="Match centre"');
    expect(html).toContain('id="tab-scorecard"');
    expect(html).toContain('aria-controls="panel-scorecard"');
    expect(html.match(/aria-selected="true"/g)).toHaveLength(1);
    expect(html.match(/aria-selected="false"/g)).toHaveLength(4);
    expect(html.match(/tabindex="0"/g)).toHaveLength(1);
    expect(html.match(/tabindex="-1"/g)).toHaveLength(4);
    expect(html).toContain('class="tab-btn selected"');
  });

  it("uses inline SVG icons and no emoji", () => {
    const html = renderBar("live");
    expect(html.match(/<svg/g)).toHaveLength(5);
    expect(html).toContain('aria-hidden="true"');
    expect(html).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
    const source = read("client/src/components/TabBar.jsx");
    expect(source).toContain("onKeyDown");
    expect(source).toContain("button.focus()");
  });
});

describe("App tab shell wiring", () => {
  const appSource = read("client/src/App.jsx");

  it("keeps every panel mounted and CSS-hidden instead of unmounting", () => {
    for (const id of ["live", "scorecard", "stats", "predict", "chat"]) {
      expect(appSource).toContain(`id="panel-${id}"`);
      expect(appSource).toContain(`aria-labelledby="tab-${id}"`);
      expect(appSource).toContain(`hidden={activeTab !== "${id}"}`);
    }
    expect(appSource).not.toContain('activeTab === "live" &&');
    expect(appSource).not.toContain('activeTab === "chat" &&');
    expect(appSource).not.toContain('activeTab === "predict" &&');
    const styles = read("client/src/styles.css");
    expect(styles).toContain(".tab-panel[hidden] { display: none; }");
  });

  it("keeps live state components mounted across tabs", () => {
    expect(appSource).toContain("<ChatPanel");
    expect(appSource).toContain("<PredictCard");
    expect(appSource).toContain("<ScorecardView");
    expect(appSource).toContain("<MatchCharts");
    expect(appSource).toContain("new WebSocket");
    const tabStateIndex = appSource.indexOf("const [activeTab");
    const socketEffectIndex = appSource.indexOf("new WebSocket");
    expect(tabStateIndex).toBeGreaterThan(-1);
    expect(socketEffectIndex).toBeGreaterThan(tabStateIndex);
    expect(appSource).toContain("}, [selectedMatchId, fetchLeaderboard, fetchMyPrediction, fetchCaptain]);");
  });

  it("shows the scorebug strip and tab bar outside the panels", () => {
    const stripIndex = appSource.indexOf('className="scorebug-strip"');
    const tabBarIndex = appSource.indexOf("<TabBar");
    const livePanelIndex = appSource.indexOf('id="panel-live"');
    expect(stripIndex).toBeGreaterThan(-1);
    expect(tabBarIndex).toBeGreaterThan(stripIndex);
    expect(livePanelIndex).toBeGreaterThan(tabBarIndex);
    expect(appSource).toContain('aria-label={t(lang, "score.aria")}');
    expect(appSource).toContain("strip-score");
  });

  it("deep-links via hash with honest back button handling", () => {
    expect(appSource).toContain("parseTabHash(window.location.hash)");
    expect(appSource).toContain('window.addEventListener("hashchange", syncTabFromHash)');
    expect(appSource).toContain('window.addEventListener("popstate", syncTabFromHash)');
    expect(appSource).toContain('window.history.pushState(null, "", tabHash(tabId))');
    expect(appSource).toContain("<TabBar activeTab={activeTab} onSelect={selectTab} lang={lang} />");
  });

  it("preserves the desktop three-column live grid", () => {
    expect(appSource).toContain('<section className="grid">');
    const styles = read("client/src/styles.css");
    expect(styles).toContain(
      ".grid { grid-template-columns: minmax(320px, 400px) minmax(360px, 1fr) minmax(320px, 380px); }"
    );
    expect(styles).toContain(".tab-bar { display: flex;");
  });

  it("gives mobile a fixed bottom nav with 48px-plus targets", () => {
    const styles = read("client/src/styles.css");
    expect(styles).toContain("position: fixed; left: 0; right: 0; bottom: 0;");
    expect(styles).toContain(".tab-btn { flex: 1; min-height: 60px;");
    expect(styles).toContain("min-width: 48px");
    expect(styles).toContain("env(safe-area-inset-bottom)");
    expect(styles).toContain("padding-bottom: calc(96px + env(safe-area-inset-bottom))");
  });

  it("leaves the guest flow unchanged", () => {
    expect(appSource).toContain("onSignIn={() => setLoginOpen(true)}");
    expect(appSource).toContain("<LoginSheet");
    expect(appSource).toContain('>{t(lang, "auth.signIn")}</button>');
    expect(appSource).not.toContain('activeTab !== "live" && !user');
  });
});
