import { afterEach, describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import App from "../client/src/App.jsx";
import ThemeToggle from "../client/src/components/ThemeToggle.jsx";
import TabBar from "../client/src/components/TabBar.jsx";
import ChatPanel from "../client/src/components/ChatPanel.jsx";
import Leaderboard from "../client/src/components/Leaderboard.jsx";
import MatchSwitcher from "../client/src/components/MatchSwitcher.jsx";
import InningsSummaryCard, { highlightText } from "../client/src/components/InningsSummaryCard.jsx";
import { ScorecardCard } from "../client/src/components/ScorecardView.jsx";
import { ChartsCard } from "../client/src/components/MatchCharts.jsx";
import { ProfileCard } from "../client/src/components/ProfileView.jsx";
import { STRINGS, inningsLabel, messageText, t, translate } from "../client/src/i18n.js";
import {
  THEME_KEY,
  applyTheme,
  initialTheme,
  isValidTheme,
  nextTheme,
  persistTheme,
  readStoredTheme,
  resolveTheme,
  shouldFollowSystem,
  systemPrefersDark
} from "../client/src/theme.js";

globalThis.React = React;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEVANAGARI = /[\u0900-\u097F]/;

function read(rel) {
  return readFileSync(path.join(root, rel), "utf8");
}

function clientFiles(dir = "client/src") {
  return readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return clientFiles(rel);
    return /\.(jsx|js)$/.test(entry.name) ? [rel] : [];
  });
}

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

const css = read("client/src/styles.css");

function tokenBlock(selectorPattern) {
  const match = css.match(new RegExp(`${selectorPattern} \\{([^}]*)\\}`));
  expect(match, `missing ${selectorPattern}`).not.toBeNull();
  const tokens = {};
  for (const line of match[1].split("\n")) {
    const decl = line.trim().match(/^(--[a-z-]+):\s*([^;]+);$/);
    if (decl) tokens[decl[1]] = decl[2].trim();
  }
  return { tokens, block: match[0] };
}

const light = tokenBlock(":root");
const dark = tokenBlock('\\[data-theme="dark"\\]');

function luminance(hex) {
  const value = hex.replace("#", "");
  const channels = [0, 2, 4].map((index) => parseInt(value.slice(index, index + 2), 16) / 255);
  const linear = channels.map((channel) =>
    channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  );
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrast(foreground, background) {
  const first = luminance(foreground);
  const second = luminance(background);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

function runThemeInit({ stored, prefersDark, storageThrows = false, getterThrows = false, matchMedia }) {
  const documentElement = { dataset: {} };
  const windowObject = {};
  if (getterThrows) {
    Object.defineProperty(windowObject, "localStorage", {
      get() {
        throw new Error("blocked");
      }
    });
  } else {
    windowObject.localStorage = {
      getItem: () => {
        if (storageThrows) throw new Error("blocked");
        return stored;
      }
    };
  }
  if (matchMedia !== "missing") {
    windowObject.matchMedia = matchMedia || (() => ({ matches: prefersDark }));
  }
  vm.runInNewContext(read("client/public/theme-init.js"), {
    window: windowObject,
    document: { documentElement }
  });
  return documentElement.dataset.theme;
}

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

const summary = {
  matchId: "demo",
  matchNumber: 1,
  innings: 1,
  teamCode: "MUM",
  source: "template",
  score: { runs: 49, wickets: 2, overs: "3.0" },
  highlights: [{ kind: "top", text: "Aarav Shah led the scoring." }],
  highlightsHi: [{ kind: "top", text: "Aarav Shah सबसे आगे रहे।" }],
  topScorer: { name: "Aarav Shah", runs: 17, balls: 5, fours: 2, sixes: 1 },
  bestBowler: { name: "Veer Saxena", wickets: 1, runsConceded: 32, overs: "2.0" },
  turningPointOver: { over: 2, runs: 18, wickets: 1, bowler: "Veer Saxena" }
};

describe("adversarial theme storage matrix", () => {
  const storedVariants = [
    "dark", "light", "DARK", "Dark", " dark ", "light ", "", " ", "sepia",
    null, undefined, 0, 1, true, false, {}, []
  ];

  it.each(storedVariants)("theme-init and theme.js agree for stored %j, system dark", (stored) => {
    expect(runThemeInit({ stored, prefersDark: true })).toBe(resolveTheme(stored, true));
  });

  it.each(storedVariants)("theme-init and theme.js agree for stored %j, system light", (stored) => {
    expect(runThemeInit({ stored, prefersDark: false })).toBe(resolveTheme(stored, false));
  });

  it("stored choice always beats the system preference in both implementations", () => {
    expect(runThemeInit({ stored: "light", prefersDark: true })).toBe("light");
    expect(runThemeInit({ stored: "dark", prefersDark: false })).toBe("dark");
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
  });

  it("case and whitespace variants are rejected, never silently normalised", () => {
    for (const value of ["DARK", "Dark", " dark", "dark ", "LIGHT", " light "]) {
      expect(isValidTheme(value)).toBe(false);
      expect(readStoredTheme({ getItem: () => value })).toBeNull();
      expect(shouldFollowSystem({ getItem: () => value })).toBe(true);
    }
  });

  it("survives throwing storage, a throwing localStorage getter and missing matchMedia", () => {
    expect(runThemeInit({ stored: null, prefersDark: true, storageThrows: true })).toBe("dark");
    expect(runThemeInit({ stored: null, prefersDark: false, storageThrows: true })).toBe("light");
    expect(runThemeInit({ stored: null, prefersDark: true, getterThrows: true })).toBe("dark");
    expect(runThemeInit({ stored: null, prefersDark: true, matchMedia: "missing" })).toBe("light");
    expect(runThemeInit({ stored: "dark", prefersDark: false, matchMedia: "missing" })).toBe("dark");
  });

  it("theme-init still sets a theme when matchMedia itself throws", () => {
    const throwing = () => {
      throw new Error("blocked");
    };
    expect(runThemeInit({ stored: null, prefersDark: false, matchMedia: throwing })).toBe("light");
    expect(runThemeInit({ stored: "dark", prefersDark: false, matchMedia: throwing })).toBe("dark");
  });

  it("theme.js helpers survive hostile storage and matchMedia shapes", () => {
    const broken = {
      getItem: () => { throw new Error("blocked"); },
      setItem: () => { throw new Error("blocked"); }
    };
    expect(readStoredTheme(broken)).toBeNull();
    expect(persistTheme(broken, "dark")).toBe(false);
    expect(readStoredTheme(undefined)).toBeNull();
    expect(readStoredTheme({})).toBeNull();
    expect(readStoredTheme({ getItem: () => 42 })).toBeNull();
    expect(systemPrefersDark(undefined)).toBe(false);
    expect(systemPrefersDark(null)).toBe(false);
    expect(systemPrefersDark(() => null)).toBe(false);
    expect(systemPrefersDark(() => { throw new Error("blocked"); })).toBe(false);
    expect(systemPrefersDark(() => ({ matches: "yes" }))).toBe(true);
    expect(initialTheme()).toBe("light");
    expect(initialTheme(null)).toBe("light");
  });

  it("persist and apply report failure honestly for unusable targets", () => {
    expect(persistTheme(null, "dark")).toBe(false);
    expect(persistTheme(undefined, "dark")).toBe(false);
    expect(persistTheme({}, "dark")).toBe(false);
    expect(persistTheme({ setItem: "nope" }, "dark")).toBe(false);
    expect(applyTheme("dark", {})).toBe(false);
    expect(applyTheme("dark", { dataset: null })).toBe(false);
  });

  it("initialTheme precedence cannot be hijacked by invalid root values", () => {
    const storage = { getItem: () => "light" };
    const darkSystem = () => ({ matches: true });
    for (const rootTheme of ["DARK", " dark ", "", null, undefined, 42, {}]) {
      expect(initialTheme({ storage, matchMediaFn: darkSystem, rootTheme })).toBe("light");
    }
    expect(initialTheme({ storage, matchMediaFn: darkSystem, rootTheme: "dark" })).toBe("dark");
    expect(nextTheme("dark")).toBe("light");
    expect(nextTheme("light")).toBe("dark");
    expect(nextTheme(undefined)).toBe("dark");
    expect(THEME_KEY).toBe("krikbuzz-theme");
  });

  it("App renders instead of crashing when localStorage throws on every access", () => {
    globalThis.localStorage = {
      getItem: () => { throw new Error("blocked"); },
      setItem: () => { throw new Error("blocked"); },
      removeItem: () => { throw new Error("blocked"); }
    };
    const html = renderToStaticMarkup(React.createElement(App));
    expect(html).toContain("Krikbuzz Live");
    expect(html).toContain(">Sign in</button>");
  });
});

describe("adversarial token and colour audit", () => {
  it("keeps exactly 32 tokens in parity with valid colour values in both themes", () => {
    expect(Object.keys(light.tokens)).toHaveLength(32);
    expect(Object.keys(dark.tokens).sort()).toEqual(Object.keys(light.tokens).sort());
    for (const tokens of [light.tokens, dark.tokens]) {
      for (const [name, value] of Object.entries(tokens)) {
        expect(value, name).toMatch(/^(#[0-9a-f]{6}|rgba\(\d+, \d+, \d+, \.\d+\))$/);
      }
    }
    expect(luminance(dark.tokens["--bg"])).toBeLessThan(luminance(light.tokens["--bg"]));
    expect(luminance(dark.tokens["--text"])).toBeGreaterThan(luminance(light.tokens["--text"]));
  });

  it("finds no stray hex, rgb, hsl or named colours outside the token blocks", () => {
    const outside = css.replace(light.block, "").replace(dark.block, "");
    expect(outside.match(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/g)).toBeNull();
    const named = outside.match(
      /:\s*(white|black|red|green|blue|yellow|orange|purple|pink|brown|gray|grey|silver|gold|navy|teal|maroon|olive|lime|aqua|fuchsia)\b/g
    );
    expect(named).toBeNull();
    expect(outside).not.toMatch(/var\(--[a-z-]+,\s*#/);
  });

  it("finds no inline colours in any client source except the share-card canvas", () => {
    const offenders = [];
    for (const file of clientFiles()) {
      if (file === "client/src/share-card.js") continue;
      const source = read(file);
      if (/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/.test(source)) offenders.push(file);
      if (/"(white|black|red|green|blue|yellow|orange|purple|pink|brown|gray|grey)"/.test(source)) {
        offenders.push(file);
      }
      if (/(fill|stroke)="(?!none|currentColor|var\(--)[^"]+"/.test(source)) offenders.push(file);
    }
    expect(offenders).toEqual([]);
  });

  it("defines every var referenced anywhere in both themes, with none unused by accident", () => {
    const used = new Set();
    for (const source of [css, ...clientFiles().map(read)]) {
      for (const match of source.matchAll(/var\((--[a-z-]+)\)/g)) used.add(match[1]);
    }
    expect(used.size).toBeGreaterThan(25);
    for (const token of used) {
      expect(light.tokens[token], `light ${token}`).toBeDefined();
      expect(dark.tokens[token], `dark ${token}`).toBeDefined();
    }
  });

  it("tokenises every chart SVG paint class", () => {
    for (const rule of [
      ".chart-axis {", ".chart-value {", ".chart-grid {", ".chart-baseline {",
      ".chart-bar {", ".chart-wicket {", ".chart-wicket-text {", ".chart-line-1 {",
      ".chart-line-2 {", ".chart-worm-wicket {", ".chart-target {",
      ".chart-target-label {", ".chart-end-label-1 {", ".chart-end-label-2 {"
    ]) {
      const index = css.indexOf(rule);
      expect(index, rule).toBeGreaterThan(-1);
      expect(css.slice(index, css.indexOf("}", index)), rule).toContain("var(--");
    }
  });

  it("keeps the share-card canvas on its fixed light palette, theme and lang unaware", () => {
    const share = read("client/src/share-card.js");
    expect(share).toContain('const INK = "#0e241a"');
    expect(share).toContain('const WHITE = "#ffffff"');
    expect(share).not.toContain("data-theme");
    expect(share).not.toContain("localStorage");
    expect(share).not.toContain("krikbuzz-theme");
    expect(share).not.toMatch(/var\(--/);
  });

  it("matches the no-flash inline backgrounds to the token backgrounds exactly", () => {
    const html = read("client/index.html");
    expect(html).toContain(`html{background:${light.tokens["--bg"]}}`);
    expect(html).toContain(`html[data-theme="dark"]{background:${dark.tokens["--bg"]}}`);
    expect(html).not.toContain('data-theme="dark" lang');
    expect(html).toContain('<html lang="en">');
  });

  it("does not weaken CSP scriptSrc for the external theme-init script", () => {
    const app = read("server/src/app.js");
    expect(app).toContain("scriptSrc: [\"'self'\"]");
    expect(app).not.toMatch(/scriptSrc:[^\]]*(unsafe-inline|unsafe-eval|data:|blob:|\*)/);
    const html = read("client/index.html");
    const scripts = html.match(/<script[^>]*>/g) || [];
    expect(scripts.length).toBeGreaterThan(0);
    expect(scripts.every((tag) => tag.includes("src="))).toBe(true);
    expect(html.indexOf("/theme-init.js")).toBeLessThan(html.indexOf("/src/main.jsx"));
  });
});

describe("adversarial contrast recomputation", () => {
  const textPairs = [
    ["--text", "--card"], ["--text", "--bg"], ["--text", "--soft"], ["--text", "--bubble"],
    ["--text-strong", "--card"], ["--text-strong", "--bg"], ["--text-strong", "--soft"],
    ["--muted", "--card"], ["--muted", "--bg"], ["--muted", "--soft"], ["--muted", "--bubble"],
    ["--pitch-text", "--card"], ["--pitch-text", "--bg"], ["--pitch-text", "--soft"],
    ["--live-text", "--card"], ["--danger-text", "--danger-bg"], ["--danger-text", "--card"],
    ["--danger-text", "--soft"], ["--amber-text", "--adjacent-bg"], ["--amber-text", "--card"],
    ["--on-ink", "--ink"], ["--on-ink-muted", "--ink"], ["--on-ink-soft", "--ink"],
    ["--on-ink-danger", "--ink"], ["--on-ink", "--pitch"], ["--on-ink", "--pitch-dark"],
    ["--on-ink", "--live"], ["--ink", "--amber"], ["--chip-text", "--chip-bg"],
    ["--amber-bright", "--ink"]
  ];

  it.each([["light", light.tokens], ["dark", dark.tokens]])(
    "%s extended text pairs meet AA 4.5:1",
    (_name, tokens) => {
      for (const [foreground, background] of textPairs) {
        const ratio = contrast(tokens[foreground], tokens[background]);
        expect(ratio, `${foreground} on ${background} = ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  );

  it.each([["light", light.tokens], ["dark", dark.tokens]])(
    "%s chart and focus graphics meet 3:1 on their surfaces",
    (_name, tokens) => {
      for (const token of ["--focus", "--chart-pitch", "--chart-amber", "--live"]) {
        const ratio = contrast(tokens[token], tokens["--card"]);
        expect(ratio, `${token} on --card = ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(3);
      }
      expect(contrast(tokens["--amber"], tokens["--ink"])).toBeGreaterThanOrEqual(3);
      expect(contrast(tokens["--focus"], tokens["--bg"])).toBeGreaterThanOrEqual(3);
    }
  );

  it("focus outline stays visible on the ink topbar in both themes", () => {
    for (const [name, tokens] of [["light", light.tokens], ["dark", dark.tokens]]) {
      const ratio = contrast(tokens["--focus"], tokens["--ink"]);
      expect(ratio, `${name} --focus on --ink = ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(3);
    }
  });
});

describe("adversarial toggle and fresh-load behaviour", () => {
  it("renders switch semantics in both states and both languages", () => {
    const cases = [
      ["light", "en", "false", "Switch to dark theme", "Dark"],
      ["dark", "en", "true", "Switch to light theme", "Light"],
      ["light", "hi", "false", null, "डार्क"],
      ["dark", "hi", "true", null, "लाइट"]
    ];
    for (const [theme, lang, checked, aria, label] of cases) {
      const html = renderToStaticMarkup(React.createElement(ThemeToggle, { theme, lang }));
      expect(html).toContain('role="switch"');
      expect(html).toContain(`aria-checked="${checked}"`);
      expect(html).toContain(`>${label}</span>`);
      if (aria) expect(html).toContain(`aria-label="${aria}"`);
      else expect(html).toMatch(/aria-label="[^"]*[\u0900-\u097F][^"]*"/);
      expect(html).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    }
  });

  it("degrades sanely for invalid theme and lang props", () => {
    const html = renderToStaticMarkup(
      React.createElement(ThemeToggle, { theme: "sepia", lang: "fr" })
    );
    expect(html).toContain('aria-checked="false"');
    expect(html).toContain(">Dark</span>");
    expect(html).toContain('aria-label="Switch to dark theme"');
  });

  it("fresh App SSR is light English with no dark marker anywhere", () => {
    installLocalStorage();
    const html = renderToStaticMarkup(React.createElement(App));
    expect(html).not.toContain('data-theme="dark"');
    expect(html).toContain('aria-checked="false"');
    expect(html).toContain(">Sign in</button>");
    expect(html).toContain(">Dark</span>");
  });
});

describe("adversarial i18n dictionary", () => {
  it("holds exactly 377 keys in parity with no blank values either side", () => {
    expect(Object.keys(STRINGS.en)).toHaveLength(377);
    expect(Object.keys(STRINGS.hi).sort()).toEqual(Object.keys(STRINGS.en).sort());
    for (const dict of [STRINGS.en, STRINGS.hi]) {
      for (const [key, value] of Object.entries(dict)) {
        expect(typeof value, key).toBe("string");
        expect(value.trim(), key).not.toBe("");
      }
    }
  });

  it("keeps placeholder multisets identical, duplicates included", () => {
    const placeholders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
    for (const key of Object.keys(STRINGS.en)) {
      expect(placeholders(STRINGS.hi[key]), key).toEqual(placeholders(STRINGS.en[key]));
    }
  });

  it("allows only declared Latin invariants inside Hindi values", () => {
    const allowedLatin = new Set(["Krikbuzz", "Live", "AI", "NRR", "SR", "s", "PNG"]);
    for (const [key, value] of Object.entries(STRINGS.hi)) {
      const latin = value.replace(/\{[^}]+\}/g, "").match(/[A-Za-z]+/g) || [];
      for (const word of latin) {
        expect(allowedLatin.has(word), `${key} leaks Latin word ${word}`).toBe(true);
      }
      if (!DEVANAGARI.test(value)) {
        expect(value, key).toBe(STRINGS.en[key]);
      } else {
        expect(value, key).not.toBe(STRINGS.en[key]);
      }
    }
  });

  it("interpolates every key in both languages with no placeholder left behind", () => {
    for (const key of Object.keys(STRINGS.en)) {
      const vars = {};
      for (const match of STRINGS.en[key].matchAll(/\{(\w+)\}/g)) vars[match[1]] = "X9";
      for (const lang of ["en", "hi"]) {
        const text = t(lang, key, vars);
        expect(text.trim(), `${lang} ${key}`).not.toBe("");
        expect(text, `${lang} ${key}`).not.toMatch(/\{\w+\}/);
        expect(text, `${lang} ${key}`).not.toContain("undefined");
        expect(text, `${lang} ${key}`).not.toContain("NaN");
      }
    }
  });
});

describe("adversarial i18n fallback", () => {
  it("falls back per key for missing, empty and non-string Hindi values", () => {
    const partial = {
      en: { a: "Alpha", b: "Beta", c: "Gamma", d: "Delta" },
      hi: { a: "अल्फ़ा", b: "", c: 42, d: null }
    };
    expect(translate(partial, "hi", "a")).toBe("अल्फ़ा");
    expect(translate(partial, "hi", "b")).toBe("Beta");
    expect(translate(partial, "hi", "c")).toBe("Gamma");
    expect(translate(partial, "hi", "d")).toBe("Delta");
    expect(translate(null, "hi", "a")).toBe("a");
    expect(translate({}, "hi", "a")).toBe("a");
    expect(translate({ hi: { a: "अल्फ़ा" } }, "hi", "missing")).toBe("missing");
  });

  it("treats whitespace-only Hindi as empty and falls back to English", () => {
    const partial = { en: { hello: "Hello" }, hi: { hello: "   " } };
    expect(translate(partial, "hi", "hello")).toBe("Hello");
  });

  it("maps every invalid lang value to English", () => {
    for (const lang of ["fr", "HI", "Hi", "hi-IN", " hi", "hi ", "", null, undefined, 42, true, {}, []]) {
      expect(t(lang, "auth.signIn"), String(lang)).toBe("Sign in");
      expect(t(lang, "tab.live"), String(lang)).toBe("Live");
    }
  });

  it("cannot be tricked through prototype-chain lang or key names", () => {
    expect(t("constructor", "name")).toBe("name");
    expect(t("constructor", "auth.signIn")).toBe("Sign in");
    expect(t("__proto__", "brand")).toBe("Krikbuzz Live");
    expect(t("toString", "name")).toBe("name");
    expect(t("en", "toString")).toBe("toString");
    expect(t("hi", "constructor")).toBe("constructor");
    expect(t("hi", "__proto__")).toBe("__proto__");
  });

  it("never returns blank for unknown keys and survives hostile vars", () => {
    expect(t("hi", "no.such.key")).toBe("no.such.key");
    expect(t("en", "")).toBe("");
    expect(t("en", "score.need", { runs: 0, balls: 0 })).toBe("Need 0 off 0");
    expect(t("en", "score.need", { runs: false, balls: "" })).toBe("Need false off ");
    expect(t("en", "score.need", {})).toBe("Need {runs} off {balls}");
    expect(t("en", "score.need", null)).toBe("Need {runs} off {balls}");
    expect(t("en", "score.need", { runs: null, balls: undefined })).toBe("Need {runs} off {balls}");
    expect(t("en", "score.need", { runs: "$&", balls: "{runs}" })).toBe("Need $& off {runs}");
    expect(t("en", "score.need", { runs: 1, balls: 2, extra: "ignored" })).toBe("Need 1 off 2");
  });

  it("does not leak prototype members through placeholder names", () => {
    const strings = { en: { x: "{constructor} {toString} {hasOwnProperty}" } };
    expect(translate(strings, "en", "x", {})).toBe("{constructor} {toString} {hasOwnProperty}");
  });

  it("messageText and inningsLabel survive malformed input", () => {
    expect(messageText("hi", null)).toBe("");
    expect(messageText("hi", undefined)).toBe("");
    expect(messageText("hi", 42)).toBe("");
    expect(messageText("hi", [])).toBe("");
    expect(messageText("hi", {})).toBe("");
    expect(messageText("hi", { key: 42 })).toBe("");
    expect(messageText("hi", { key: "no.such.key" })).toBe("no.such.key");
    expect(messageText("fr", { key: "auth.signIn" })).toBe("Sign in");
    expect(messageText("hi", "Server text stays.")).toBe("Server text stays.");
    expect(inningsLabel("hi", 1)).toBe("पहली पारी");
    expect(inningsLabel("hi", 2)).toBe("दूसरी पारी");
    expect(inningsLabel("fr", 1)).toBe("1st innings");
  });
});

describe("adversarial hardcoded chrome hunt", () => {
  it("finds no literal aria-label, placeholder or title attributes in client source", () => {
    const offenders = [];
    for (const file of clientFiles()) {
      const lines = read(file).split("\n");
      lines.forEach((line, index) => {
        if (/(aria-label|placeholder|title)="[A-Za-z]/.test(line)) {
          offenders.push(`${file}:${index + 1} ${line.trim()}`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });

  it("finds no representative English chrome labels left in components", () => {
    const labels = [
      "Ball by ball", "Fan chat", "Ask the match", "Sign in to", "Loading live match",
      "Points table", "Top players", "Your captain", "Fan reactions", "Share scorecard",
      "Admin controls", "Recent form", "Your profile", "Innings summary", "Match charts",
      "Create account", "No messages yet", "Switch to dark", "Switch to light"
    ];
    const offenders = [];
    for (const file of clientFiles()) {
      if (file === "client/src/i18n.js" || file === "client/src/share-card.js") continue;
      const source = read(file);
      for (const label of labels) {
        if (source.includes(label)) offenders.push(`${file} :: ${label}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("keeps test-locked English exports out of rendered Hindi chrome", () => {
    const source = read("client/src/components/ReactionBar.jsx");
    expect(source).toContain('label: "Clap"');
    expect(source).toContain("t(lang, `reaction.${kind}`)");
    expect(source).not.toContain("{label}");
  });
});

describe("adversarial Hindi SSR and stored lang", () => {
  it.each(["HI", "hi-IN", " hi ", "", "fr", "en"])(
    "stored lang %j renders English chrome",
    (stored) => {
      installLocalStorage({ "krikbuzz-lang": stored });
      const html = renderToStaticMarkup(React.createElement(App));
      expect(html).toContain(">Sign in</button>");
      expect(html).not.toContain(">साइन इन</button>");
    }
  );

  it("Hindi App chrome carries no English aria-labels", () => {
    installLocalStorage({ "krikbuzz-lang": "hi" });
    const html = renderToStaticMarkup(React.createElement(App));
    expect(html).toContain(">साइन इन</button>");
    expect(html).not.toContain('aria-label="English commentary"');
    expect(html).not.toContain('aria-label="Hindi commentary"');
    expect(html).toContain('lang="hi"');
  });

  it("wires document lang to the active language and defaults the document to en", () => {
    const app = read("client/src/App.jsx");
    expect(app).toContain('document.documentElement.lang = lang === "hi" ? "hi" : "en"');
    expect(read("client/index.html")).toContain('<html lang="en">');
    expect(css).toContain('html[lang="hi"]');
  });

  it("round-trips hi to en to hi with byte-identical markup", () => {
    installLocalStorage({ "krikbuzz-lang": "hi" });
    const first = renderToStaticMarkup(React.createElement(App));
    installLocalStorage({ "krikbuzz-lang": "en" });
    const english = renderToStaticMarkup(React.createElement(App));
    installLocalStorage({ "krikbuzz-lang": "hi" });
    const second = renderToStaticMarkup(React.createElement(App));
    expect(second).toBe(first);
    expect(english).not.toBe(first);
    const toggleHi = renderToStaticMarkup(React.createElement(ThemeToggle, { theme: "dark", lang: "hi" }));
    const toggleEn = renderToStaticMarkup(React.createElement(ThemeToggle, { theme: "dark", lang: "en" }));
    const toggleHiAgain = renderToStaticMarkup(React.createElement(ThemeToggle, { theme: "dark", lang: "hi" }));
    expect(toggleHiAgain).toBe(toggleHi);
    expect(toggleEn).not.toBe(toggleHi);
  });

  it("keeps numbers, team codes and names byte-identical inside Hindi chrome", () => {
    const board = renderToStaticMarkup(
      React.createElement(Leaderboard, {
        lang: "hi",
        user: { id: "u1", name: "Hero Fan" },
        me: { rank: 2, points: 81, captain: null },
        leaderboard: [{ userId: "u1", name: "Hero Fan", rank: 2, points: 81, movement: 1, captain: null }]
      })
    );
    expect(board).toContain("Hero Fan");
    expect(board).toContain("81");
    expect(board).not.toMatch(/[\u0966-\u096F]/);
    const card = renderToStaticMarkup(
      React.createElement(ScorecardCard, {
        stats, selectedInnings: 1, onSelectInnings: () => {}, loading: false, error: "", onRetry: () => {}, lang: "hi"
      })
    );
    expect(card).toContain("MUM 49/2");
    expect(card).toContain("Aarav Shah");
    expect(card).toContain("17");
    expect(card).not.toMatch(/[\u0966-\u096F]/);
  });

  it("translates aria-labels across tabs, chat, switcher and profile", () => {
    const tabs = renderToStaticMarkup(
      React.createElement(TabBar, { activeTab: "live", onSelect: () => {}, lang: "hi" })
    );
    expect(tabs).toContain('aria-label="मैच सेंटर"');
    const chat = renderToStaticMarkup(
      React.createElement(ChatPanel, { matchId: "demo", user: null, token: "", liveMessages: [], lang: "hi" })
    );
    expect(chat).toMatch(/aria-label="[^"]*[\u0900-\u097F][^"]*"/);
    expect(chat).not.toContain('aria-label="Fan chat"');
    const entry = {
      id: "demo",
      teams: [{ code: "MUM", name: "Mumbai Meteors" }, { code: "DEL", name: "Delhi Dynamos" }],
      battingTeam: "MUM",
      score: { runs: 49, wickets: 2, overs: "3.0" },
      innings: 1,
      status: "live",
      paused: false
    };
    const switcher = renderToStaticMarkup(
      React.createElement(MatchSwitcher, {
        matches: [entry, { ...entry, id: "m2" }],
        selectedId: "demo",
        onSelect: () => {},
        lang: "hi"
      })
    );
    expect(switcher).toContain("MUM v DEL");
    expect(switcher).toMatch(/aria-label="[^"]*[\u0900-\u097F][^"]*"/);
    expect(switcher).not.toContain("Currently watching");
    const profile = renderToStaticMarkup(
      React.createElement(ProfileCard, {
        user: null, stats: null, loading: false, error: "", onSignIn: () => {}, onClose: () => {}, lang: "hi"
      })
    );
    expect(profile).toContain("आपकी प्रोफ़ाइल");
  });

  it("keeps A6 feed and summary Hindi selection intact", () => {
    const app = read("client/src/App.jsx");
    expect(app).toContain('const hindi = lang === "hi" && ball.commentaryHi;');
    expect(app).toContain('lang={hindi ? "hi" : "en"}');
    expect(highlightText(summary, summary.highlights[0], "hi")).toBe("Aarav Shah सबसे आगे रहे।");
    expect(highlightText(summary, summary.highlights[0], "en")).toBe("Aarav Shah led the scoring.");
    expect(highlightText({ highlightsHi: [] }, summary.highlights[0], "hi")).toBe("Aarav Shah led the scoring.");
    const card = renderToStaticMarkup(
      React.createElement(InningsSummaryCard, {
        matchId: "demo",
        match: { matchNumber: 1, innings: 1, status: "innings_break" },
        liveSummary: summary,
        lang: "hi"
      })
    );
    expect(card).toContain("Aarav Shah सबसे आगे रहे।");
    expect(card).toContain("MUM");
    expect(card).toContain("49/2");
  });
});

describe("adversarial dark plus Hindi regression SSR", () => {
  it("renders tabs, scorecard, charts, profile and summary in dark Hindi without junk text", () => {
    const html = renderToStaticMarkup(
      React.createElement(
        "div",
        { "data-theme": "dark", lang: "hi" },
        React.createElement(ThemeToggle, { theme: "dark", lang: "hi" }),
        React.createElement(TabBar, { activeTab: "stats", onSelect: () => {}, lang: "hi" }),
        React.createElement(ScorecardCard, {
          stats, selectedInnings: 1, onSelectInnings: () => {}, loading: false, error: "", onRetry: () => {}, lang: "hi"
        }),
        React.createElement(ChartsCard, {
          stats, selectedInnings: 1, onSelectInnings: () => {}, loading: false, error: "", onRetry: () => {}, lang: "hi"
        }),
        React.createElement(ProfileCard, {
          user: null, stats: null, loading: false, error: "", onSignIn: () => {}, onClose: () => {}, lang: "hi"
        }),
        React.createElement(InningsSummaryCard, {
          matchId: "demo",
          match: { matchNumber: 1, innings: 1, status: "innings_break" },
          liveSummary: summary,
          lang: "hi"
        })
      )
    );
    expect(html).toContain('data-theme="dark"');
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain("स्कोरकार्ड");
    expect(html).toContain("आंकड़े");
    expect(html).toContain("आपकी प्रोफ़ाइल");
    expect(html).toContain("MUM 49/2");
    expect(html).toContain("<svg");
    expect(html).not.toContain("NaN");
    expect(html).not.toContain("undefined");
    expect(html).not.toContain("[object");
    expect(html).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });

  it("keeps every tab panel mounted and hidden by active tab in App source", () => {
    const app = read("client/src/App.jsx");
    for (const tab of ["live", "scorecard", "stats", "predict", "chat"]) {
      expect(app).toContain(`id="panel-${tab}"`);
      expect(app).toContain(`hidden={activeTab !== "${tab}"}`);
    }
    expect(app.match(/role="tabpanel"/g)).toHaveLength(5);
    const tabs = renderToStaticMarkup(
      React.createElement(TabBar, { activeTab: "chat", onSelect: () => {}, lang: "hi" })
    );
    expect(tabs).toContain('aria-selected="true"');
    expect(tabs).toContain(">चैट</span>");
  });

  it("renders charts and scorecard in light English as the unchanged baseline", () => {
    const html = renderToStaticMarkup(
      React.createElement(
        "div",
        { "data-theme": "light", lang: "en" },
        React.createElement(ScorecardCard, {
          stats, selectedInnings: 1, onSelectInnings: () => {}, loading: false, error: "", onRetry: () => {}, lang: "en"
        }),
        React.createElement(ChartsCard, {
          stats, selectedInnings: 1, onSelectInnings: () => {}, loading: false, error: "", onRetry: () => {}, lang: "en"
        })
      )
    );
    expect(html).toContain("<h2>Scorecard</h2>");
    expect(html).toContain("MUM 49/2");
    expect(html).not.toContain("NaN");
    expect(html).not.toContain("undefined");
  });
});
