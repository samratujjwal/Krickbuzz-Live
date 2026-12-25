import { afterEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { STRINGS, inningsLabel, messageText, t, translate } from "../client/src/i18n.js";
import App from "../client/src/App.jsx";
import TabBar from "../client/src/components/TabBar.jsx";
import Leaderboard from "../client/src/components/Leaderboard.jsx";
import PredictCard from "../client/src/components/PredictCard.jsx";
import { ScorecardCard } from "../client/src/components/ScorecardView.jsx";
import { ChartsCard } from "../client/src/components/MatchCharts.jsx";
import { ProfileCard } from "../client/src/components/ProfileView.jsx";

globalThis.React = React;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function read(rel) {
  return readFileSync(path.join(root, rel), "utf8");
}

const DEVANAGARI = /[\u0900-\u097F]/;
const INVARIANT_KEYS = [
  "brand",
  "points.colNrr",
  "top.sr",
  "scorecard.colSr",
  "chat.cooldownBtn",
  "profile.captainTitle",
  "captain.badgeTeam"
];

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

describe("B8 dictionary parity and Hindi coverage", () => {
  it("has exactly the same keys in English and Hindi", () => {
    expect(Object.keys(STRINGS.hi).sort()).toEqual(Object.keys(STRINGS.en).sort());
    expect(Object.keys(STRINGS.en).length).toBeGreaterThan(300);
  });

  it("gives every Hindi value Devanagari text or a listed invariant", () => {
    for (const [key, value] of Object.entries(STRINGS.hi)) {
      expect(typeof value, key).toBe("string");
      expect(value.trim(), key).not.toBe("");
      if (!DEVANAGARI.test(value)) {
        expect(INVARIANT_KEYS, key).toContain(key);
      }
    }
    for (const key of INVARIANT_KEYS) {
      expect(STRINGS.hi[key]).toBe(STRINGS.en[key]);
    }
  });

  it("keeps the same placeholders in English and Hindi for every key", () => {
    const placeholders = (text) =>
      [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
    for (const key of Object.keys(STRINGS.en)) {
      expect(placeholders(STRINGS.hi[key]), key).toEqual(placeholders(STRINGS.en[key]));
    }
  });

  it("never leaves an English chrome sentence as the Hindi value", () => {
    for (const key of Object.keys(STRINGS.en)) {
      if (INVARIANT_KEYS.includes(key)) continue;
      expect(STRINGS.hi[key], key).not.toBe(STRINGS.en[key]);
    }
  });
});

describe("B8 fallback behaviour", () => {
  it("falls back to English per missing Hindi key, never blank", () => {
    const partial = { en: { hello: "Hello", bye: "Bye" }, hi: { hello: "नमस्ते" } };
    expect(translate(partial, "hi", "hello")).toBe("नमस्ते");
    expect(translate(partial, "hi", "bye")).toBe("Bye");
    expect(translate(partial, "hi", "bye")).not.toBe("");
  });

  it("treats an empty Hindi value as missing and uses English", () => {
    const partial = { en: { hello: "Hello" }, hi: { hello: "" } };
    expect(translate(partial, "hi", "hello")).toBe("Hello");
  });

  it("returns a non-blank string for unknown keys and unknown languages", () => {
    expect(t("hi", "no.such.key")).toBe("no.such.key");
    expect(t("fr", "auth.signIn")).toBe("Sign in");
    expect(t(undefined, "auth.signIn")).toBe("Sign in");
    expect(t(null, "tab.live")).toBe("Live");
  });

  it("interpolates vars and leaves unknown placeholders untouched", () => {
    expect(t("hi", "predict.title", { over: 5 })).toBe("ओवर 5 का अनुमान");
    expect(t("en", "predict.title", {})).toBe("Predict over {over}");
    expect(t("en", "score.need", { runs: 12, balls: 6 })).toBe("Need 12 off 6");
  });

  it("resolves stored message keys in the active language and passes server text through", () => {
    const stored = { key: "predict.msgLocked", vars: { bucket: "11+", over: 5 } };
    expect(messageText("en", stored)).toBe("Prediction locked: 11+ runs in over 5.");
    expect(messageText("hi", stored)).toBe("अनुमान लॉक हो गया: ओवर 5 में 11+ रन।");
    expect(messageText("hi", "Server said no.")).toBe("Server said no.");
    expect(messageText("hi", "")).toBe("");
    expect(messageText("hi", null)).toBe("");
  });

  it("labels innings in both languages", () => {
    expect(inningsLabel("en", 1)).toBe("1st innings");
    expect(inningsLabel("en", 2)).toBe("2nd innings");
    expect(inningsLabel("hi", 1)).toBe("पहली पारी");
    expect(inningsLabel("hi", 2)).toBe("दूसरी पारी");
  });
});

describe("B8 no hardcoded chrome strings left in audited components", () => {
  const audited = {
    "client/src/App.jsx": [
      '"Ball by ball"', '"Fan chat"', '"Ask the match"', '"Live score"',
      '"This over"', '"Sign in"', '"Sign out"', '"Profile"',
      '"Loading live match"', '"First ball is on its way."', '"Bowling:"'
    ],
    "client/src/components/TabBar.jsx": ['"Match centre"', '"Scorecard"', '"Predict"'],
    "client/src/components/ThemeToggle.jsx": ['"Dark"', '"Light"', "Switch to"],
    "client/src/components/MatchSwitcher.jsx": ['"Live matches"', '"PAUSED"', "Currently watching"],
    "client/src/components/Leaderboard.jsx": ['"Leaderboard"', "Your rank", "No points yet"],
    "client/src/components/PointsTable.jsx": ['"Points table"', "No results yet", "Tournament standings"],
    "client/src/components/TopPlayersCard.jsx": ['"Top players"', '"Top scorers"', "No runs scored yet"],
    "client/src/components/PredictCard.jsx": [
      '"Your captain"', "Predict over", "Locked in:", "Sign in to lock",
      "Loading squads", "Captain bonus:"
    ],
    "client/src/components/ChatPanel.jsx": [
      '"Fan chat"', "No messages yet", "Sign in to join", '"Say something..."'
    ],
    "client/src/components/AskPanel.jsx": [
      '"Ask the match"', "Who is the top scorer?", "From match data",
      '"Ask about this match..."', "Sign in to ask"
    ],
    "client/src/components/LoginSheet.jsx": [
      '"Create account"', '"Password"', "New here?", "Please wait"
    ],
    "client/src/components/ReactionBar.jsx": ['"Fan reactions"', "Sign in to react", "React to this over"],
    "client/src/components/ShareCardButton.jsx": ['"Share scorecard"', "Scorecard shared", "Share cancelled"],
    "client/src/components/AdminControls.jsx": ['"Admin controls"', '"Bowl one ball"', '"RUNNING"'],
    "client/src/components/ScorecardView.jsx": [
      '"Scorecard"', '"Did not bat:', '"Fall of wickets:', "Loading scorecard"
    ],
    "client/src/components/MatchCharts.jsx": [
      '"Match charts"', "Loading charts", "cumulative runs", "Runs and wickets per over"
    ],
    "client/src/components/InningsSummaryCard.jsx": [
      '"Innings summary"', '"Top scorer"', '"Best bowler"', '"Turning point"'
    ],
    "client/src/components/ProfileView.jsx": [
      '"Your profile"', '"Recent predictions"', '"Captain history"', "Sign in to see your profile"
    ],
    "client/src/components/PlayerProfileSheet.jsx": [
      '"Recent form"', '"Strike rate"', "Loading player profile"
    ]
  };

  it("finds none of the old English chrome labels in component source", () => {
    for (const [file, labels] of Object.entries(audited)) {
      const source = read(file);
      for (const label of labels) {
        expect(source, `${file} still contains ${label}`).not.toContain(label);
      }
    }
  });

  it("wires lang from App into every chrome component", () => {
    const app = read("client/src/App.jsx");
    for (const needle of [
      "<ThemeToggle theme={theme} onToggle={chooseTheme} lang={lang} />",
      "<TabBar activeTab={activeTab} onSelect={selectTab} lang={lang} />",
      "<PointsTable lang={lang} />",
      "<TopPlayersCard onSelectPlayer={setSelectedPlayer} lang={lang} />",
      "lang={lang}"
    ]) {
      expect(app).toContain(needle);
    }
    expect(app.match(/lang=\{lang\}/g).length).toBeGreaterThanOrEqual(18);
  });
});

describe("B8 SSR chrome in Hindi and English", () => {
  it("renders the App header in Hindi when krikbuzz-lang is hi", () => {
    installLocalStorage({ "krikbuzz-lang": "hi" });
    const html = renderToStaticMarkup(React.createElement(App));
    expect(html).toContain('aria-label="कमेंट्री की भाषा"');
    expect(html).toContain(">साइन इन</button>");
    expect(html).toContain("प्रोफ़ाइल");
    expect(html).toContain("डार्क");
    expect(html).toContain("लाइव मैच लोड हो रहा है...");
    expect(html).not.toContain(">Sign in</button>");
  });

  it("renders the App header in English by default", () => {
    installLocalStorage();
    const html = renderToStaticMarkup(React.createElement(App));
    expect(html).toContain('aria-label="Commentary language"');
    expect(html).toContain(">Sign in</button>");
    expect(html).toContain("Profile");
    expect(html).toContain("Dark");
    expect(html).toContain("Loading live match...");
  });

  it("renders tabs and bottom-nav labels in Hindi and English", () => {
    const hi = renderToStaticMarkup(
      React.createElement(TabBar, { activeTab: "live", onSelect: () => {}, lang: "hi" })
    );
    for (const label of ["लाइव", "स्कोरकार्ड", "आंकड़े", "अनुमान", "चैट"]) {
      expect(hi).toContain(`>${label}</span>`);
    }
    expect(hi).toContain('aria-label="मैच सेंटर"');
    const en = renderToStaticMarkup(
      React.createElement(TabBar, { activeTab: "live", onSelect: () => {} })
    );
    for (const label of ["Live", "Scorecard", "Stats", "Predict", "Chat"]) {
      expect(en).toContain(`>${label}</span>`);
    }
    expect(en).toContain('aria-label="Match centre"');
  });

  it("renders card titles in Hindi with numbers and names unchanged", () => {
    const board = renderToStaticMarkup(
      React.createElement(Leaderboard, {
        lang: "hi",
        user: { id: "u1", name: "Hero Fan" },
        me: { rank: 2, points: 81, captain: null },
        leaderboard: [
          { userId: "u1", name: "Hero Fan", rank: 2, points: 81, movement: 1, captain: null }
        ]
      })
    );
    expect(board).toContain("<h2>लीडरबोर्ड</h2>");
    expect(board).toContain("आपकी रैंक 2");
    expect(board).toContain("81 पॉइंट");
    expect(board).toContain("Hero Fan");

    const predict = renderToStaticMarkup(
      React.createElement(PredictCard, {
        lang: "hi",
        match: {
          matchNumber: 1,
          innings: 1,
          status: "live",
          score: { legalBalls: 12 }
        },
        user: null,
        token: "",
        leaderboard: [],
        myPrediction: null,
        onPredict: () => {}
      })
    );
    expect(predict).toContain("ओवर 3 का अनुमान");
    expect(predict).toContain("आपका कप्तान");
    expect(predict).toContain("0-5");
    expect(predict).toContain("11+");
  });

  it("renders scorecard and charts chrome in Hindi with team codes unchanged", () => {
    const stats = {
      innings: [
        {
          innings: 1,
          battingTeam: { code: "MUM", name: "Mumbai Meteors" },
          bowlingTeam: { code: "DEL", name: "Delhi Dynamos" },
          total: { runs: 49, wickets: 2, overs: "3.0", runRate: 16.33 },
          target: null,
          batting: [
            {
              name: "Aarav Shah",
              runs: 17,
              balls: 5,
              fours: 2,
              sixes: 1,
              strikeRate: 340,
              notOut: true,
              dismissal: "not out"
            }
          ],
          bowling: [
            { name: "Veer Saxena", overs: "2.0", maidens: 0, runs: 32, wickets: 1, economy: 16 }
          ],
          extras: { total: 2, wides: 1, wideCount: 1, noBalls: 1, noBallCount: 1, byes: 0, legByes: 0 },
          didNotBat: ["Kabir Singh"],
          fallOfWickets: [{ wicket: 1, score: 11, batter: "Rohan Verma", over: "0.3" }],
          manhattan: [{ over: 1, runs: 12, wickets: 1 }],
          worm: [{ over: 0, runs: 0, wickets: 0 }, { over: 1, runs: 12, wickets: 1 }]
        }
      ]
    };
    const card = renderToStaticMarkup(
      React.createElement(ScorecardCard, {
        stats,
        selectedInnings: 1,
        onSelectInnings: () => {},
        loading: false,
        error: "",
        onRetry: () => {},
        lang: "hi"
      })
    );
    expect(card).toContain("<h2>स्कोरकार्ड</h2>");
    expect(card).toContain("पहली पारी");
    expect(card).toContain("MUM 49/2");
    expect(card).toContain("Aarav Shah");
    expect(card).toContain("एक्स्ट्रा 2");
    expect(card).toContain("बल्लेबाज़ी नहीं की:");
    expect(card).toContain("विकेट गिरने का क्रम:");

    const charts = renderToStaticMarkup(
      React.createElement(ChartsCard, {
        stats,
        selectedInnings: 1,
        onSelectInnings: () => {},
        loading: false,
        error: "",
        onRetry: () => {},
        lang: "hi"
      })
    );
    expect(charts).toContain("<h2>आंकड़े</h2>");
    expect(charts).toContain("मैनहट्टन · Mumbai Meteors (पहली पारी)");
    expect(charts).toContain("वर्म · कुल रन");
    expect(charts).toContain("MUM 49/2");
  });

  it("renders the guest profile in Hindi", () => {
    const html = renderToStaticMarkup(
      React.createElement(ProfileCard, {
        user: null,
        stats: null,
        loading: false,
        error: "",
        onSignIn: () => {},
        onClose: () => {},
        lang: "hi"
      })
    );
    expect(html).toContain("आपकी प्रोफ़ाइल");
    expect(html).toContain("अपनी प्रोफ़ाइल देखने के लिए साइन इन करें");
    expect(html).toContain(">साइन इन</button>");
  });
});

describe("B8 toggle round-trip is lossless", () => {
  it("renders identical Hindi chrome after an English round-trip", () => {
    installLocalStorage({ "krikbuzz-lang": "hi" });
    const first = renderToStaticMarkup(React.createElement(App));
    installLocalStorage({ "krikbuzz-lang": "en" });
    const english = renderToStaticMarkup(React.createElement(App));
    installLocalStorage({ "krikbuzz-lang": "hi" });
    const second = renderToStaticMarkup(React.createElement(App));
    expect(second).toBe(first);
    expect(english).not.toBe(first);
    expect(english).toContain(">Sign in</button>");
  });

  it("returns every key to its exact English and Hindi text", () => {
    for (const key of Object.keys(STRINGS.en)) {
      expect(t("en", key)).toBe(STRINGS.en[key]);
      expect(t("hi", key)).toBe(STRINGS.hi[key]);
      expect(t("en", key)).toBe(STRINGS.en[key]);
    }
  });

  it("keeps the A6 toggle storage contract untouched", () => {
    const app = read("client/src/App.jsx");
    expect(app).toContain('const LANG_KEY = "krikbuzz-lang";');
    expect(app).toContain('onClick={() => chooseLang("en")}');
    expect(app).toContain('onClick={() => chooseLang("hi")}');
    expect(app).toContain('const hindi = lang === "hi" && ball.commentaryHi;');
  });
});

describe("B8 390px Hindi layout rules", () => {
  const styles = read("client/src/styles.css");

  it("lets tab, header and button labels wrap instead of overflowing", () => {
    expect(styles).toContain(".tab-label { overflow-wrap: anywhere;");
    expect(styles).toContain(".tab-btn { min-width: 0; }");
    expect(styles).toContain(".topbar-btn { overflow-wrap: anywhere;");
    expect(styles).toContain(".reaction-label { overflow-wrap: anywhere;");
    expect(styles).toContain(".bucket-label { overflow-wrap: anywhere;");
  });

  it("shrinks bottom-nav and header type at phone width", () => {
    const phone = styles.slice(styles.lastIndexOf("@media (max-width: 480px)"));
    expect(phone).toContain(".tab-btn { font-size: 12px;");
    expect(phone).toContain(".brand { font-size: 20px; }");
    expect(phone).toContain(".points-table thead th { white-space: normal;");
  });

  it("drops Latin letter-spacing and uppercase transforms for Devanagari chrome", () => {
    expect(styles).toContain('html[lang="hi"] .reaction-label');
    expect(styles).toContain("letter-spacing: 0;");
    expect(styles).toContain("text-transform: none;");
  });
});
