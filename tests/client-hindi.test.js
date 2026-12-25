import { afterEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import App from "../client/src/App.jsx";
import InningsSummaryCard, { highlightText } from "../client/src/components/InningsSummaryCard.jsx";
import { t } from "../client/src/i18n.js";

globalThis.React = React;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const appSource = readFileSync(path.join(root, "client/src/App.jsx"), "utf8");
const cardSource = readFileSync(
  path.join(root, "client/src/components/InningsSummaryCard.jsx"),
  "utf8"
);

function installLocalStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key)
  };
  return store;
}

afterEach(() => {
  delete globalThis.localStorage;
});

function renderApp() {
  return renderToStaticMarkup(React.createElement(App));
}

describe("A5 EN/HI toggle render", () => {
  it("renders EN pressed and Hindi unpressed by default", () => {
    installLocalStorage();
    const html = renderApp();
    expect(html).toContain('role="group"');
    expect(html).toContain('aria-label="Commentary language"');
    expect(html.match(/aria-pressed=/g)).toHaveLength(2);
    expect(html).toMatch(
      /class="lang-btn selected" aria-pressed="true" aria-label="English commentary">EN</
    );
    expect(html).toMatch(
      /class="lang-btn" aria-pressed="false" aria-label="Hindi commentary" lang="hi">हिंदी</
    );
  });

  it("renders Hindi pressed when krikbuzz-lang is stored as hi", () => {
    installLocalStorage({ "krikbuzz-lang": "hi" });
    const html = renderApp();
    expect(html.match(/aria-pressed=/g)).toHaveLength(2);
    expect(html).toContain(
      `class="lang-btn" aria-pressed="false" aria-label="${t("hi", "lang.englishAria")}">EN<`
    );
    expect(html).toContain(
      `class="lang-btn selected" aria-pressed="true" aria-label="${t("hi", "lang.hindiAria")}" lang="hi">हिंदी<`
    );
  });

  it("falls back to English for any other stored language value", () => {
    installLocalStorage({ "krikbuzz-lang": "fr" });
    const html = renderApp();
    expect(html).toMatch(/aria-pressed="true" aria-label="English commentary"/);
    expect(html).toMatch(/aria-pressed="false" aria-label="Hindi commentary"/);
  });

  it("persists the choice to localStorage under krikbuzz-lang", () => {
    expect(appSource).toContain('const LANG_KEY = "krikbuzz-lang";');
    expect(appSource).toContain('localStorage.getItem(LANG_KEY) === "hi" ? "hi" : "en"');
    expect(appSource).toContain("useState(storedLang)");
    expect(appSource).toMatch(
      /function chooseLang\(nextLang\) \{\s*setLang\(nextLang\);\s*try \{\s*localStorage\.setItem\(LANG_KEY, nextLang\);/
    );
    expect(appSource).toContain('onClick={() => chooseLang("en")}');
    expect(appSource).toContain('onClick={() => chooseLang("hi")}');
  });
});

describe("A5 ball feed language selection", () => {
  it("shows Hindi commentary in Hindi mode with English fallback per ball", () => {
    expect(appSource).toContain('const hindi = lang === "hi" && ball.commentaryHi;');
    expect(appSource).toContain(
      '<p lang={hindi ? "hi" : "en"}>{hindi ? ball.commentaryHi : ball.commentary}</p>'
    );
    expect(appSource).toContain(
      "const source = hindi ? ball.commentaryHiSource : ball.commentarySource;"
    );
  });

  it("merges commentary_update Hindi fields without dropping the template fallback", () => {
    expect(appSource).toContain("commentaryHi: update.commentaryHi || ball.commentaryHi || null,");
    expect(appSource).toContain(
      'commentaryHiSource: update.commentaryHiSource || ball.commentaryHiSource || "template"'
    );
    expect(appSource).toContain("if (seq && (update.commentary || update.commentaryHi)) {");
  });

  it("passes the selected language into the innings summary card", () => {
    expect(appSource).toContain("lang={lang}");
    expect(cardSource).toContain('lang = "en"');
  });
});

const englishHighlights = [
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
];

const hindiHighlights = [
  {
    kind: "turning_point",
    text: "ओवर 2 ने पारी का रुख़ बदल दिया: 17 रन और 1 विकेट, गेंदबाज़ी Rudra Pratap की थी।"
  },
  {
    kind: "top_scorer",
    text: "Aarav Shah MUM के लिए सबसे ज़्यादा रन बनाने वाले बल्लेबाज़ रहे: 17 रन, 5 गेंदें (2 चौके, 1 छक्के)।"
  },
  {
    kind: "best_bowler",
    text: "Veer Saxena गेंदबाज़ों में सबसे अच्छे रहे: 2.0 ओवर में 1 विकेट, 32 रन दिए।"
  }
];

function summaryFixture(overrides = {}) {
  return {
    id: "summary-1",
    matchId: "demo",
    matchNumber: 1,
    innings: 1,
    teamCode: "MUM",
    score: { runs: 49, wickets: 2, legalBalls: 18, overs: "3.0" },
    highlights: englishHighlights,
    highlightsHi: hindiHighlights,
    topScorer: { name: "Aarav Shah", runs: 17, balls: 5, fours: 2, sixes: 1 },
    bestBowler: { name: "Veer Saxena", wickets: 1, runsConceded: 32, legalBalls: 12, overs: "2.0" },
    turningPointOver: { over: 2, runs: 17, wickets: 1, bowler: "Rudra Pratap" },
    source: "template",
    ...overrides
  };
}

function renderCard(props) {
  return renderToStaticMarkup(
    React.createElement(InningsSummaryCard, {
      matchId: "demo",
      match: { matchNumber: 1, innings: 2, status: "innings_break" },
      ...props
    })
  );
}

describe("A6 highlightText", () => {
  it("picks the Hindi highlight by kind, not by position", () => {
    const summary = summaryFixture();
    expect(highlightText(summary, englishHighlights[0], "hi")).toBe(hindiHighlights[1].text);
    expect(highlightText(summary, englishHighlights[1], "hi")).toBe(hindiHighlights[2].text);
    expect(highlightText(summary, englishHighlights[2], "hi")).toBe(hindiHighlights[0].text);
  });

  it("returns English in English mode and for an unknown language", () => {
    const summary = summaryFixture();
    for (const lang of ["en", undefined, null, "fr"]) {
      expect(highlightText(summary, englishHighlights[0], lang)).toBe(englishHighlights[0].text);
    }
  });

  it("falls back to English when Hindi highlights are missing, empty or partial", () => {
    const oldSummary = summaryFixture();
    delete oldSummary.highlightsHi;
    expect(highlightText(oldSummary, englishHighlights[0], "hi")).toBe(englishHighlights[0].text);
    expect(
      highlightText(summaryFixture({ highlightsHi: [] }), englishHighlights[0], "hi")
    ).toBe(englishHighlights[0].text);
    expect(
      highlightText(
        summaryFixture({ highlightsHi: [hindiHighlights[1]] }),
        englishHighlights[1],
        "hi"
      )
    ).toBe(englishHighlights[1].text);
    expect(
      highlightText(
        summaryFixture({ highlightsHi: [{ kind: "top_scorer", text: "" }] }),
        englishHighlights[0],
        "hi"
      )
    ).toBe(englishHighlights[0].text);
    expect(highlightText(null, englishHighlights[0], "hi")).toBe(englishHighlights[0].text);
  });
});

describe("A6 summary card language render", () => {
  it("renders Hindi highlights with a Hindi lang attribute in Hindi mode", () => {
    const html = renderCard({ liveSummary: summaryFixture(), lang: "hi" });
    expect(html).toContain('<ol class="summary-highlights" lang="hi">');
    expect(html.match(/<li>/g)).toHaveLength(3);
    for (const highlight of hindiHighlights) {
      expect(html).toContain(highlight.text);
    }
    for (const highlight of englishHighlights) {
      expect(html).not.toContain(highlight.text);
    }
  });

  it("renders English highlights in English mode", () => {
    const html = renderCard({ liveSummary: summaryFixture(), lang: "en" });
    expect(html).toContain('<ol class="summary-highlights" lang="en">');
    for (const highlight of englishHighlights) {
      expect(html).toContain(highlight.text);
    }
    for (const highlight of hindiHighlights) {
      expect(html).not.toContain(highlight.text);
    }
  });

  it("falls back to English highlights for an old summary in Hindi mode", () => {
    const oldSummary = summaryFixture();
    delete oldSummary.highlightsHi;
    const html = renderCard({ liveSummary: oldSummary, lang: "hi" });
    expect(html.match(/<li>/g)).toHaveLength(3);
    for (const highlight of englishHighlights) {
      expect(html).toContain(highlight.text);
    }
  });
});
