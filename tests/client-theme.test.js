import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ThemeToggle from "../client/src/components/ThemeToggle.jsx";
import ChatPanel from "../client/src/components/ChatPanel.jsx";
import {
  THEME_KEY,
  applyTheme,
  initialTheme,
  isValidTheme,
  nextTheme,
  persistTheme,
  readStoredTheme,
  resolveTheme,
  shouldFollowSystem
} from "../client/src/theme.js";

globalThis.React = React;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function read(rel) {
  return readFileSync(path.join(root, rel), "utf8");
}

function clientSourceFiles(dir = "client/src") {
  return readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return clientSourceFiles(rel);
    return /\.(jsx|js)$/.test(entry.name) ? [rel] : [];
  });
}

const COLOUR_PATTERN = /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/g;

function tokenBlock(css, selectorPattern) {
  const match = css.match(new RegExp(`${selectorPattern} \\{([^}]*)\\}`));
  expect(match, `missing token block ${selectorPattern}`).not.toBeNull();
  const tokens = {};
  for (const line of match[1].split("\n")) {
    const decl = line.trim().match(/^(--[a-z-]+):\s*([^;]+);$/);
    if (decl) tokens[decl[1]] = decl[2].trim();
  }
  return { tokens, block: match[0] };
}

function luminance(hex) {
  const value = hex.replace("#", "");
  const channels = [0, 2, 4].map((index) => parseInt(value.slice(index, index + 2), 16) / 255);
  const linear = channels.map((channel) =>
    channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  );
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrastRatio(foreground, background) {
  const first = luminance(foreground);
  const second = luminance(background);
  const lighter = Math.max(first, second);
  const darker = Math.min(first, second);
  return (lighter + 0.05) / (darker + 0.05);
}

const css = read("client/src/styles.css");
const light = tokenBlock(css, ":root");
const dark = tokenBlock(css, '\\[data-theme="dark"\\]');

describe("B7 token audit", () => {
  it("defines the same complete token set for light and dark", () => {
    expect(Object.keys(dark.tokens).sort()).toEqual(Object.keys(light.tokens).sort());
    expect(Object.keys(light.tokens).length).toBeGreaterThanOrEqual(30);
  });

  it("keeps pitch, amber and live semantics unchanged across themes", () => {
    for (const token of ["--pitch", "--pitch-dark", "--live", "--amber", "--chip-bg", "--chip-text"]) {
      expect(dark.tokens[token]).toBe(light.tokens[token]);
    }
    expect(dark.tokens["--bg"]).not.toBe(light.tokens["--bg"]);
    expect(dark.tokens["--card"]).not.toBe(light.tokens["--card"]);
    expect(dark.tokens["--text"]).not.toBe(light.tokens["--text"]);
  });

  it("has no stray hex or rgb colours in styles.css outside token definitions", () => {
    const outsideTokens = css.replace(light.block, "").replace(dark.block, "");
    expect(outsideTokens.match(COLOUR_PATTERN)).toBeNull();
  });

  it("has no inline colours in client components, share-card canvas exempt", () => {
    const offenders = clientSourceFiles()
      .filter((file) => file !== "client/src/share-card.js")
      .filter((file) => read(file).match(COLOUR_PATTERN));
    expect(offenders).toEqual([]);
    expect(read("client/src/share-card.js").match(COLOUR_PATTERN).length).toBeGreaterThan(0);
  });

  it("defines every CSS variable used by styles and components in both themes", () => {
    const used = new Set();
    for (const source of [css, ...clientSourceFiles().map(read)]) {
      for (const match of source.matchAll(/var\((--[a-z-]+)\)/g)) used.add(match[1]);
    }
    for (const token of used) {
      expect(light.tokens[token], `light missing ${token}`).toBeDefined();
      expect(dark.tokens[token], `dark missing ${token}`).toBeDefined();
    }
  });

  it("themes every named surface through tokens", () => {
    for (const selector of [
      ".scorebug", ".scorebug-strip", ".tab-bar", ".chart-bar", ".chart-line-1",
      ".scorecard-table", ".points-table", ".player-sheet", ".profile-sheet",
      ".rank-pinned", ".reaction-btn", ".summary-card", ".share-card-btn",
      ".theme-toggle-btn"
    ]) {
      expect(css).toContain(selector);
    }
    expect(css).toContain('[data-theme="dark"] .scorebug');
    expect(css).toContain("color-scheme: dark");
    expect(css).toContain("color-scheme: light");
  });
});

describe("B7 contrast", () => {
  const textPairs = [
    ["--text", "--card"], ["--text", "--bg"], ["--text", "--soft"], ["--text", "--bubble"],
    ["--muted", "--card"], ["--muted", "--bg"], ["--muted", "--soft"],
    ["--pitch-text", "--card"], ["--pitch-text", "--soft"],
    ["--live-text", "--card"], ["--danger-text", "--danger-bg"], ["--danger-text", "--card"],
    ["--amber-text", "--adjacent-bg"], ["--on-ink", "--ink"], ["--on-ink-muted", "--ink"],
    ["--on-ink-soft", "--ink"], ["--on-ink-danger", "--ink"],
    ["--on-ink", "--pitch"], ["--on-ink", "--pitch-dark"], ["--on-ink", "--live"],
    ["--ink", "--amber"], ["--chip-text", "--chip-bg"], ["--amber-bright", "--ink"]
  ];

  it.each([["light", light.tokens], ["dark", dark.tokens]])(
    "%s theme text pairs meet WCAG AA 4.5:1",
    (_name, tokens) => {
      for (const [foreground, background] of textPairs) {
        const ratio = contrastRatio(tokens[foreground], tokens[background]);
        expect(ratio, `${foreground} on ${background} = ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  );

  it.each([["light", light.tokens], ["dark", dark.tokens]])(
    "%s theme focus and chart graphics meet 3:1",
    (_name, tokens) => {
      for (const token of ["--focus", "--chart-pitch", "--chart-amber", "--live"]) {
        const ratio = contrastRatio(tokens[token], tokens["--card"]);
        expect(ratio, `${token} on --card = ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(3);
      }
    }
  );
});

describe("B7 theme resolution and persistence", () => {
  it("defaults to light with no stored choice and no system preference", () => {
    expect(resolveTheme(null, false)).toBe("light");
    expect(resolveTheme(undefined, undefined)).toBe("light");
    expect(initialTheme({})).toBe("light");
  });

  it("respects prefers-color-scheme only when no stored choice exists", () => {
    expect(resolveTheme(null, true)).toBe("dark");
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
  });

  it("falls back when the stored value is invalid", () => {
    expect(resolveTheme("blue", false)).toBe("light");
    expect(resolveTheme("blue", true)).toBe("dark");
    expect(resolveTheme("", true)).toBe("dark");
    expect(isValidTheme("DARK")).toBe(false);
  });

  it("persists the toggle choice under krikbuzz-theme and reads it back", () => {
    const store = new Map();
    const storage = {
      getItem: (key) => store.get(key) ?? null,
      setItem: (key, value) => store.set(key, value)
    };
    expect(THEME_KEY).toBe("krikbuzz-theme");
    expect(persistTheme(storage, "dark")).toBe(true);
    expect(store.get("krikbuzz-theme")).toBe("dark");
    expect(readStoredTheme(storage)).toBe("dark");
    expect(shouldFollowSystem(storage)).toBe(false);
    expect(persistTheme(storage, "blue")).toBe(false);
    expect(readStoredTheme(storage)).toBe("dark");
    expect(nextTheme("dark")).toBe("light");
    expect(nextTheme("light")).toBe("dark");
  });

  it("survives storage that throws or holds an invalid value", () => {
    const broken = {
      getItem: () => { throw new Error("blocked"); },
      setItem: () => { throw new Error("blocked"); }
    };
    expect(readStoredTheme(broken)).toBeNull();
    expect(persistTheme(broken, "dark")).toBe(false);
    expect(shouldFollowSystem(broken)).toBe(true);
    expect(readStoredTheme({ getItem: () => "sepia" })).toBeNull();
    expect(readStoredTheme(null)).toBeNull();
  });

  it("prefers the theme-init root attribute, then stored, then system", () => {
    const storage = { getItem: () => "light" };
    const darkSystem = () => ({ matches: true });
    expect(initialTheme({ storage, matchMediaFn: darkSystem, rootTheme: "dark" })).toBe("dark");
    expect(initialTheme({ storage, matchMediaFn: darkSystem, rootTheme: "bogus" })).toBe("light");
    expect(initialTheme({ storage: null, matchMediaFn: darkSystem })).toBe("dark");
    expect(initialTheme({ storage: null, matchMediaFn: () => ({ matches: false }) })).toBe("light");
  });

  it("applies only valid themes to the root element", () => {
    const rootElement = { dataset: {} };
    expect(applyTheme("dark", rootElement)).toBe(true);
    expect(rootElement.dataset.theme).toBe("dark");
    expect(applyTheme("blue", rootElement)).toBe(false);
    expect(rootElement.dataset.theme).toBe("dark");
    expect(applyTheme("light", null)).toBe(false);
  });
});

describe("B7 no-flash init under the existing CSP", () => {
  it("loads an external classic theme-init script before the app module, no inline script", () => {
    const html = read("client/index.html");
    expect(html).toContain('<script src="/theme-init.js"></script>');
    expect(html.indexOf("/theme-init.js")).toBeLessThan(html.indexOf("/src/main.jsx"));
    expect(html).toContain('html[data-theme="dark"]{background:');
    const scripts = html.match(/<script[^>]*>/g) || [];
    expect(scripts.every((tag) => tag.includes("src="))).toBe(true);
  });

  it("does not weaken the server CSP to allow inline scripts", () => {
    const app = read("server/src/app.js");
    expect(app).toContain('scriptSrc: ["\'self\'"]');
    expect(app).not.toMatch(/scriptSrc:[^\]]*unsafe-inline/);
  });

  function runThemeInit({ stored, prefersDark, storageThrows = false }) {
    const documentElement = { dataset: {} };
    const context = {
      window: {
        localStorage: {
          getItem: () => {
            if (storageThrows) throw new Error("blocked");
            return stored;
          }
        },
        matchMedia: () => ({ matches: prefersDark })
      },
      document: { documentElement }
    };
    vm.runInNewContext(read("client/public/theme-init.js"), context);
    return documentElement.dataset.theme;
  }

  it("theme-init honours stored choice over system preference", () => {
    expect(runThemeInit({ stored: "light", prefersDark: true })).toBe("light");
    expect(runThemeInit({ stored: "dark", prefersDark: false })).toBe("dark");
  });

  it("theme-init falls back to system, then light, and survives blocked storage", () => {
    expect(runThemeInit({ stored: null, prefersDark: true })).toBe("dark");
    expect(runThemeInit({ stored: null, prefersDark: false })).toBe("light");
    expect(runThemeInit({ stored: "blue", prefersDark: false })).toBe("light");
    expect(runThemeInit({ stored: "blue", prefersDark: true })).toBe("dark");
    expect(runThemeInit({ stored: null, prefersDark: true, storageThrows: true })).toBe("dark");
    expect(runThemeInit({ stored: null, prefersDark: false, storageThrows: true })).toBe("light");
  });
});

describe("B7 SSR both themes", () => {
  it("renders the header toggle for light and dark with checked state and label", () => {
    const lightHtml = renderToStaticMarkup(React.createElement(ThemeToggle, { theme: "light" }));
    expect(lightHtml).toContain('aria-checked="false"');
    expect(lightHtml).toContain('aria-label="Switch to dark theme"');
    expect(lightHtml).toContain("Dark");
    expect(lightHtml).toContain("<svg");
    const darkHtml = renderToStaticMarkup(React.createElement(ThemeToggle, { theme: "dark" }));
    expect(darkHtml).toContain('aria-checked="true"');
    expect(darkHtml).toContain('aria-label="Switch to light theme"');
    expect(darkHtml).toContain("Light");
    expect(darkHtml).toContain("<svg");
  });

  it("renders themed surfaces under both data-theme values", () => {
    for (const theme of ["light", "dark"]) {
      const html = renderToStaticMarkup(
        React.createElement(
          "div",
          { "data-theme": theme },
          React.createElement(ThemeToggle, { theme }),
          React.createElement(ChatPanel, { matchId: "demo", user: null, token: "", liveMessages: [] })
        )
      );
      expect(html).toContain(`data-theme="${theme}"`);
      expect(html).toContain("Fan chat");
      expect(html).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    }
  });

  it("wires the toggle into the App header with persistence on user choice only", () => {
    const app = read("client/src/App.jsx");
    expect(app).toContain("<ThemeToggle theme={theme} onToggle={chooseTheme} lang={lang} />");
    expect(app).toContain("persistTheme(safeStorage(), next)");
    expect(app).toContain("shouldFollowSystem(safeStorage())");
  });
});
