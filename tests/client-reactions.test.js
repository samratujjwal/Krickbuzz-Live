import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactionBar, {
  REACTION_KINDS,
  emptyCounts,
  reactionOver
} from "../client/src/components/ReactionBar.jsx";

globalThis.React = React;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const barSource = readFileSync(
  path.join(root, "client/src/components/ReactionBar.jsx"),
  "utf8"
);
const appSource = readFileSync(path.join(root, "client/src/App.jsx"), "utf8");
const styles = readFileSync(path.join(root, "client/src/styles.css"), "utf8");

const harness = vi.hoisted(() => ({
  active: false,
  states: [],
  setters: [],
  refs: [],
  effects: [],
  stateCursor: 0,
  refCursor: 0
}));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    default: actual.default || actual,
    useState(initial) {
      if (!harness.active) return actual.useState(initial);
      const index = harness.stateCursor;
      harness.stateCursor += 1;
      if (!(index in harness.states)) {
        harness.states[index] = typeof initial === "function" ? initial() : initial;
      }
      if (!harness.setters[index]) {
        harness.setters[index] = (next) => {
          harness.states[index] =
            typeof next === "function" ? next(harness.states[index]) : next;
        };
      }
      return [harness.states[index], harness.setters[index]];
    },
    useRef(initial) {
      if (!harness.active) return actual.useRef(initial);
      const index = harness.refCursor;
      harness.refCursor += 1;
      if (!harness.refs[index]) harness.refs[index] = { current: initial };
      return harness.refs[index];
    },
    useEffect(effect, deps) {
      if (!harness.active) return actual.useEffect(effect, deps);
      harness.effects.push(effect);
      return undefined;
    }
  };
});

const originalFetch = globalThis.fetch;
const fan = { id: "fan-1", name: "Reaction Fan", role: "fan" };
const EMOJI_PATTERN = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/u;

function matchFixture(overrides = {}) {
  return {
    matchNumber: 1,
    innings: 1,
    score: { legalBalls: 0 },
    ...overrides
  };
}

function resetHarness() {
  harness.active = false;
  harness.states = [];
  harness.setters = [];
  harness.refs = [];
  harness.effects = [];
  harness.stateCursor = 0;
  harness.refCursor = 0;
}

afterEach(() => {
  resetHarness();
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

function renderBar(props = {}) {
  return renderToStaticMarkup(
    React.createElement(ReactionBar, {
      matchId: "demo",
      match: matchFixture(),
      user: fan,
      token: "token-123",
      liveReactions: null,
      onSignIn: () => {},
      ...props
    })
  );
}

function harnessRender(props = {}) {
  harness.active = true;
  harness.stateCursor = 0;
  harness.refCursor = 0;
  harness.effects = [];
  return ReactionBar({
    matchId: "demo",
    match: matchFixture(),
    user: fan,
    token: "token-123",
    liveReactions: null,
    onSignIn: () => {},
    ...props
  });
}

function walk(node, visit) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit);
    return;
  }
  visit(node);
  walk(node.props ? node.props.children : null, visit);
}

function findAll(tree, predicate) {
  const found = [];
  walk(tree, (node) => {
    if (node.props && predicate(node)) found.push(node);
  });
  return found;
}

function reactionButton(tree, label) {
  return findAll(
    tree,
    (node) =>
      node.type === "button" &&
      typeof node.props["aria-label"] === "string" &&
      node.props["aria-label"].startsWith(`${label} reaction,`)
  )[0];
}

function treeText(tree) {
  const parts = [];
  const collect = (node) => {
    if (typeof node === "string" || typeof node === "number") {
      parts.push(String(node));
      return;
    }
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const child of node) collect(child);
      return;
    }
    collect(node.props ? node.props.children : null);
  };
  collect(tree);
  return parts.join(" ").replace(/\s+/g, " ");
}

async function flushMicrotasks() {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
  await new Promise((resolve) => setImmediate(resolve));
}

describe("A12 reaction helpers", () => {
  it("exports the four kinds in order with labels", () => {
    expect(REACTION_KINDS).toEqual([
      { kind: "clap", label: "Clap" },
      { kind: "fire", label: "Fire" },
      { kind: "shock", label: "Shock" },
      { kind: "heart", label: "Heart" }
    ]);
    expect(emptyCounts()).toEqual({ clap: 0, fire: 0, shock: 0, heart: 0 });
  });

  it("derives the current over from legal balls with a cap of 20", () => {
    const overAt = (legalBalls) => reactionOver(matchFixture({ score: { legalBalls } }));
    expect(overAt(0)).toBe(1);
    expect(overAt(5)).toBe(1);
    expect(overAt(6)).toBe(2);
    expect(overAt(11)).toBe(2);
    expect(overAt(12)).toBe(3);
    expect(overAt(113)).toBe(19);
    expect(overAt(114)).toBe(20);
    expect(overAt(119)).toBe(20);
    expect(overAt(120)).toBe(20);
    expect(reactionOver(null)).toBe(1);
    expect(reactionOver({})).toBe(1);
    expect(reactionOver(matchFixture({ score: {} }))).toBe(1);
  });
});

describe("A12 ReactionBar SSR", () => {
  it("renders four SVG buttons with aria-labels, zero counts and scope text", () => {
    const html = renderBar();
    expect(html).toContain('aria-label="Fan reactions"');
    expect(html).toContain("<h2>Fan reactions</h2>");
    expect(html).toContain("1st innings · Over 1");
    expect(html).toContain('role="group"');
    expect(html).toContain('aria-label="React to this over"');
    for (const { kind, label } of REACTION_KINDS) {
      expect(html).toContain(`class="reaction-btn reaction-${kind}"`);
      expect(html).toContain(`aria-label="${label} reaction, 0 this over"`);
      expect(html).toContain(`<span class="reaction-label">${label}</span>`);
    }
    expect(html.match(/<button/g)).toHaveLength(4);
    expect(html.match(/<svg/g)).toHaveLength(4);
    expect(html.match(/class="reaction-count">0<\/span>/g)).toHaveLength(4);
    expect(html).not.toContain("Sign in to react to this over.");
    expect(html).not.toContain('role="status"');
  });

  it("renders no emoji in the bar or its source", () => {
    const html = renderBar();
    expect(EMOJI_PATTERN.test(html)).toBe(false);
    expect(EMOJI_PATTERN.test(barSource)).toBe(false);
  });

  it("shows second innings and the derived over in the scope text", () => {
    const html = renderBar({
      match: matchFixture({ innings: 2, score: { legalBalls: 13 } })
    });
    expect(html).toContain("2nd innings · Over 3");
    const capped = renderBar({
      match: matchFixture({ innings: 2, score: { legalBalls: 120 } })
    });
    expect(capped).toContain("2nd innings · Over 20");
  });

  it("shows the sign-in note to guests only", () => {
    const guest = renderBar({ user: null, token: "" });
    expect(guest).toContain("Sign in to react to this over.");
    expect(guest.match(/<button/g)).toHaveLength(4);
    const noToken = renderBar({ token: "" });
    expect(noToken).not.toContain("Sign in to react to this over.");
  });
});

describe("A12 App wiring and styles", () => {
  it("wires liveReactions state, the socket handler and the bar under the scorebug", () => {
    expect(appSource).toContain(
      'import ReactionBar from "./components/ReactionBar.jsx";'
    );
    expect(appSource).toContain("const [liveReactions, setLiveReactions] = useState(null);");
    expect(appSource).toContain('if (message.type === "reactions" && message.counts) {');
    expect(appSource).toContain("setLiveReactions(message);");
    expect(appSource).toContain("setLiveReactions(null);");
    const scorebugAt = appSource.indexOf('className="card scorebug"');
    const barAt = appSource.indexOf("<ReactionBar");
    const summaryAt = appSource.indexOf("<InningsSummaryCard");
    expect(scorebugAt).toBeGreaterThan(-1);
    expect(barAt).toBeGreaterThan(scorebugAt);
    expect(summaryAt).toBeGreaterThan(barAt);
    expect(appSource).toContain("liveReactions={liveReactions}");
    expect(appSource).toContain("onSignIn={() => setLoginOpen(true)}");
  });

  it("keeps large tap targets, the tap animation and reduced-motion support", () => {
    expect(styles).toMatch(/\.reaction-btn \{[^}]*min-height: 76px/);
    expect(styles).toMatch(/\.reaction-btn \{[^}]*min-width: 48px/);
    expect(styles).toContain(".reaction-icon.tapped { animation: reaction-pop .35s ease; }");
    expect(styles).toContain("@media (prefers-reduced-motion: reduce)");
    expect(styles).toMatch(/\.reaction-count \{[^}]*Barlow Condensed/);
  });
});

describe("A12 ReactionBar interaction", () => {
  it("opens login on guest tap and sends nothing", async () => {
    const onSignIn = vi.fn();
    const fetchMock = vi.fn(async () => {
      throw new Error("must not fetch");
    });
    globalThis.fetch = fetchMock;
    const tree = harnessRender({ user: null, token: "", onSignIn });
    await reactionButton(tree, "Fire").props.onClick();
    expect(onSignIn).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();

    resetHarness();
    const noTokenTree = harnessRender({ token: "", onSignIn });
    await reactionButton(noTokenTree, "Clap").props.onClick();
    expect(onSignIn).toHaveBeenCalledTimes(2);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("posts the kind with auth and merges the returned counts", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        matchId: "demo",
        matchNumber: 1,
        innings: 1,
        over: 1,
        counts: { clap: 7, fire: 2, shock: 0, heart: 1 },
        total: 10,
        kind: "clap"
      })
    }));
    globalThis.fetch = fetchMock;
    let tree = harnessRender();
    await reactionButton(tree, "Clap").props.onClick();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/matches/demo/reactions");
    expect(options.method).toBe("POST");
    expect(options.headers.Authorization).toBe("Bearer token-123");
    expect(JSON.parse(options.body)).toEqual({ kind: "clap" });
    tree = harnessRender();
    expect(reactionButton(tree, "Clap").props["aria-label"]).toBe(
      "Clap reaction, 7 this over"
    );
    expect(reactionButton(tree, "Fire").props["aria-label"]).toBe(
      "Fire reaction, 2 this over"
    );
    expect(reactionButton(tree, "Heart").props["aria-label"]).toBe(
      "Heart reaction, 1 this over"
    );
    expect(findAll(tree, (node) => node.props.role === "status")).toHaveLength(0);
  });

  it("merges live counts by per-kind maximum and ignores other scopes", () => {
    globalThis.fetch = vi.fn(async () => ({ ok: false, json: async () => ({}) }));
    const live = (counts, overrides = {}) => ({
      type: "reactions",
      matchId: "demo",
      matchNumber: 1,
      innings: 1,
      over: 1,
      counts,
      total: 0,
      ...overrides
    });
    let tree = harnessRender({
      liveReactions: live({ clap: 5, fire: 1, shock: 0, heart: 0 })
    });
    for (const effect of harness.effects) effect();
    tree = harnessRender({
      liveReactions: live({ clap: 5, fire: 1, shock: 0, heart: 0 })
    });
    expect(reactionButton(tree, "Clap").props["aria-label"]).toBe(
      "Clap reaction, 5 this over"
    );

    tree = harnessRender({
      liveReactions: live({ clap: 2, fire: 4, shock: 0, heart: 0 })
    });
    harness.effects[1]();
    tree = harnessRender({
      liveReactions: live({ clap: 2, fire: 4, shock: 0, heart: 0 })
    });
    expect(reactionButton(tree, "Clap").props["aria-label"]).toBe(
      "Clap reaction, 5 this over"
    );
    expect(reactionButton(tree, "Fire").props["aria-label"]).toBe(
      "Fire reaction, 4 this over"
    );

    tree = harnessRender({
      liveReactions: live(
        { clap: 99, fire: 99, shock: 99, heart: 99 },
        { over: 2 }
      )
    });
    harness.effects[1]();
    tree = harnessRender({
      liveReactions: live({ clap: 99, fire: 99, shock: 99, heart: 99 }, { over: 2 })
    });
    expect(reactionButton(tree, "Clap").props["aria-label"]).toBe(
      "Clap reaction, 5 this over"
    );
    expect(reactionButton(tree, "Fire").props["aria-label"]).toBe(
      "Fire reaction, 4 this over"
    );
  });

  it("loads counts for the scope on mount and resets when the over changes", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        matchId: "demo",
        matchNumber: 1,
        innings: 1,
        over: 1,
        counts: { clap: 3, fire: 0, shock: 1, heart: 0 },
        total: 4
      })
    }));
    globalThis.fetch = fetchMock;
    let tree = harnessRender();
    harness.effects[0]();
    await flushMicrotasks();
    expect(fetchMock).toHaveBeenCalledWith("/api/matches/demo/reactions");
    tree = harnessRender();
    expect(reactionButton(tree, "Clap").props["aria-label"]).toBe(
      "Clap reaction, 3 this over"
    );
    expect(reactionButton(tree, "Shock").props["aria-label"]).toBe(
      "Shock reaction, 1 this over"
    );

    fetchMock.mockImplementation(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        matchId: "demo",
        matchNumber: 1,
        innings: 1,
        over: 2,
        counts: { clap: 0, fire: 1, shock: 0, heart: 0 },
        total: 1
      })
    }));
    const nextOver = matchFixture({ score: { legalBalls: 6 } });
    tree = harnessRender({ match: nextOver });
    harness.effects[0]();
    tree = harnessRender({ match: nextOver });
    expect(reactionButton(tree, "Clap").props["aria-label"]).toBe(
      "Clap reaction, 0 this over"
    );
    await flushMicrotasks();
    tree = harnessRender({ match: nextOver });
    expect(treeText(tree)).toContain("Over 2");
    expect(reactionButton(tree, "Fire").props["aria-label"]).toBe(
      "Fire reaction, 1 this over"
    );
    expect(reactionButton(tree, "Shock").props["aria-label"]).toBe(
      "Shock reaction, 0 this over"
    );
  });

  it("shows the server message with role status on 429", async () => {
    globalThis.fetch = vi.fn(async () => ({
      ok: false,
      status: 429,
      json: async () => ({
        error: { code: "RATE_LIMITED", message: "Too many reactions. Try again in 8 seconds." }
      })
    }));
    let tree = harnessRender();
    await reactionButton(tree, "Heart").props.onClick();
    tree = harnessRender();
    const status = findAll(tree, (node) => node.props.role === "status");
    expect(status).toHaveLength(1);
    expect(treeText(status[0])).toContain("Too many reactions. Try again in 8 seconds.");
  });

  it("shows the session message and opens login on 401", async () => {
    const onSignIn = vi.fn();
    globalThis.fetch = vi.fn(async () => ({
      ok: false,
      status: 401,
      json: async () => ({ error: { code: "UNAUTHORIZED", message: "Login required" } })
    }));
    let tree = harnessRender({ onSignIn });
    await reactionButton(tree, "Shock").props.onClick();
    expect(onSignIn).toHaveBeenCalledTimes(1);
    tree = harnessRender({ onSignIn });
    const status = findAll(tree, (node) => node.props.role === "status");
    expect(status).toHaveLength(1);
    expect(treeText(status[0])).toContain(
      "Your session has expired. Sign in again to react."
    );
  });

  it("shows a connection message when the request fails", async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new Error("offline");
    });
    let tree = harnessRender();
    await reactionButton(tree, "Fire").props.onClick();
    tree = harnessRender();
    const status = findAll(tree, (node) => node.props.role === "status");
    expect(status).toHaveLength(1);
    expect(treeText(status[0])).toContain(
      "Reaction could not be sent. Check your connection and try again."
    );
  });
});
