import { afterEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import AskPanel, {
  getSpeechRecognitionCtor,
  voiceErrorMessage
} from "../client/src/components/AskPanel.jsx";

globalThis.React = React;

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
const fan = { id: "fan-1", name: "Voice Fan", role: "fan" };

class FakeRecognition {
  static instances = [];
  static startError = null;
  static constructError = null;

  constructor() {
    if (FakeRecognition.constructError) throw FakeRecognition.constructError;
    this.lang = "";
    this.interimResults = false;
    this.continuous = true;
    this.maxAlternatives = 0;
    this.onresult = null;
    this.onerror = null;
    this.onend = null;
    this.startCalls = 0;
    this.abortCalls = 0;
    FakeRecognition.instances.push(this);
  }

  start() {
    this.startCalls += 1;
    if (FakeRecognition.startError) throw FakeRecognition.startError;
  }

  abort() {
    this.abortCalls += 1;
  }
}

function installWindow(props = {}) {
  globalThis.window = { ...props };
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
  delete globalThis.window;
  globalThis.fetch = originalFetch;
  FakeRecognition.instances = [];
  FakeRecognition.startError = null;
  FakeRecognition.constructError = null;
  vi.restoreAllMocks();
});

function renderPanel(props = {}) {
  return renderToStaticMarkup(
    React.createElement(AskPanel, {
      matchId: "demo",
      user: fan,
      token: "token-123",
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
  return AskPanel({
    matchId: "demo",
    user: fan,
    token: "token-123",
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

function micButton(tree) {
  return findAll(
    tree,
    (node) =>
      node.type === "button" &&
      (node.props["aria-label"] === "Ask by voice" ||
        node.props["aria-label"] === "Stop listening")
  )[0];
}

function askInput(tree) {
  return findAll(tree, (node) => node.type === "input" && node.props.id === "ask-input")[0];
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
  return parts.join(" ");
}

function speechResult(transcript, isFinal) {
  const result = [{ transcript }];
  result.isFinal = isFinal;
  return result;
}

async function flushMicrotasks() {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
  await new Promise((resolve) => setImmediate(resolve));
}

function mockAskFetch() {
  const fetchMock = vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      answer: "Aarav Shah is the top scorer.",
      grounded: true,
      basedOn: { overs: "3.0", score: "49/2" }
    })
  }));
  globalThis.fetch = fetchMock;
  return fetchMock;
}

describe("A10 voiceErrorMessage", () => {
  it("maps permission denial codes to the allow-access message", () => {
    const expected =
      "Microphone permission was denied. Allow microphone access in your browser, or type your question.";
    expect(voiceErrorMessage("not-allowed")).toBe(expected);
    expect(voiceErrorMessage("service-not-allowed")).toBe(expected);
  });

  it("maps no-speech, audio-capture and network to honest messages", () => {
    expect(voiceErrorMessage("no-speech")).toBe(
      "No speech was heard. Try again, or type your question."
    );
    expect(voiceErrorMessage("audio-capture")).toBe(
      "No microphone was found. Connect one, or type your question."
    );
    expect(voiceErrorMessage("network")).toBe(
      "Voice recognition needs a network connection in this browser. Check your connection, or type your question."
    );
  });

  it("stays silent for aborted and falls back for unknown codes", () => {
    expect(voiceErrorMessage("aborted")).toBe("");
    const fallback = "Voice input stopped unexpectedly. Try again, or type your question.";
    expect(voiceErrorMessage("language-not-supported")).toBe(fallback);
    expect(voiceErrorMessage("")).toBe(fallback);
    expect(voiceErrorMessage(undefined)).toBe(fallback);
    expect(voiceErrorMessage(null)).toBe(fallback);
  });
});

describe("A10 getSpeechRecognitionCtor", () => {
  it("prefers the standard constructor over the webkit prefix", () => {
    class Standard {}
    class Webkit {}
    installWindow({ SpeechRecognition: Standard, webkitSpeechRecognition: Webkit });
    expect(getSpeechRecognitionCtor()).toBe(Standard);
  });

  it("falls back to the webkit prefix when the standard one is absent", () => {
    class Webkit {}
    installWindow({ webkitSpeechRecognition: Webkit });
    expect(getSpeechRecognitionCtor()).toBe(Webkit);
    installWindow({ SpeechRecognition: undefined, webkitSpeechRecognition: Webkit });
    expect(getSpeechRecognitionCtor()).toBe(Webkit);
  });

  it("returns null when unsupported or when there is no window", () => {
    installWindow({});
    expect(getSpeechRecognitionCtor()).toBeNull();
    delete globalThis.window;
    expect(getSpeechRecognitionCtor()).toBeNull();
  });
});

describe("A10 AskPanel mic render", () => {
  it("shows the mic button to a signed-in fan when speech is supported", () => {
    installWindow({ SpeechRecognition: FakeRecognition });
    const html = renderPanel();
    expect(html).toContain('aria-label="Ask by voice"');
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain('title="Ask by voice"');
    expect(html.match(/<svg/g)).toHaveLength(1);
    expect(html).toContain('id="ask-input"');
    expect(html).toContain("Ask about this match...");
    expect(html).not.toContain("Listening...");
  });

  it("shows the mic button with only the webkit prefix available", () => {
    installWindow({ webkitSpeechRecognition: FakeRecognition });
    const html = renderPanel();
    expect(html).toContain('aria-label="Ask by voice"');
  });

  it("hides the mic button when speech recognition is unsupported", () => {
    installWindow({});
    const html = renderPanel();
    expect(html).not.toContain("Ask by voice");
    expect(html).not.toContain("<svg");
    expect(html).toContain('id="ask-input"');
    expect(html).toContain(">Ask</button>");
    expect(html).toContain("Who is the top scorer?");
  });

  it("never shows the mic to guests, supported or not", () => {
    installWindow({ SpeechRecognition: FakeRecognition });
    const guest = renderPanel({ user: null, token: "" });
    expect(guest).toContain("Sign in to ask the match");
    expect(guest).not.toContain("Ask by voice");
    expect(guest).not.toContain('id="ask-input"');
    const noToken = renderPanel({ token: "" });
    expect(noToken).toContain("Sign in to ask the match");
    expect(noToken).not.toContain("Ask by voice");
    installWindow({});
    const guestUnsupported = renderPanel({ user: null, token: "" });
    expect(guestUnsupported).not.toContain("Ask by voice");
  });
});

describe("A10 mocked recognition flow", () => {
  it("configures recognition, shows listening state, and interim speech fills the input", () => {
    installWindow({ SpeechRecognition: FakeRecognition });
    const fetchMock = mockAskFetch();
    let tree = harnessRender();
    micButton(tree).props.onClick();
    expect(FakeRecognition.instances).toHaveLength(1);
    const recognition = FakeRecognition.instances[0];
    expect(recognition.lang).toBe("en-IN");
    expect(recognition.interimResults).toBe(true);
    expect(recognition.continuous).toBe(false);
    expect(recognition.maxAlternatives).toBe(1);
    expect(recognition.startCalls).toBe(1);

    tree = harnessRender();
    expect(micButton(tree).props["aria-label"]).toBe("Stop listening");
    expect(micButton(tree).props["aria-pressed"]).toBe(true);
    expect(treeText(tree)).toContain("Listening... speak now, or tap the mic again to stop.");

    recognition.onresult({
      resultIndex: 0,
      results: [speechResult("who is top", false)]
    });
    tree = harnessRender();
    expect(askInput(tree).props.value).toBe("who is top");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(micButton(tree).props["aria-label"]).toBe("Stop listening");
  });

  it("submits a final transcript through the existing ask path", async () => {
    installWindow({ SpeechRecognition: FakeRecognition });
    const fetchMock = mockAskFetch();
    let tree = harnessRender();
    micButton(tree).props.onClick();
    const recognition = FakeRecognition.instances[0];
    recognition.onresult({
      resultIndex: 0,
      results: [speechResult("Who is the top scorer?", true)]
    });
    await flushMicrotasks();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/matches/demo/ask");
    expect(options.method).toBe("POST");
    expect(options.headers.Authorization).toBe("Bearer token-123");
    expect(JSON.parse(options.body)).toEqual({ question: "Who is the top scorer?" });
    expect(recognition.abortCalls).toBe(1);
    tree = harnessRender();
    expect(treeText(tree)).toContain("Aarav Shah is the top scorer.");
    expect(treeText(tree)).toContain("From match data");
    expect(askInput(tree).props.value).toBe("");
    expect(micButton(tree).props["aria-label"]).toBe("Ask by voice");
  });

  it("shows the honest error message and clears listening on recognition error", () => {
    installWindow({ SpeechRecognition: FakeRecognition });
    mockAskFetch();
    let tree = harnessRender();
    micButton(tree).props.onClick();
    const recognition = FakeRecognition.instances[0];
    recognition.onerror({ error: "not-allowed" });
    tree = harnessRender();
    expect(treeText(tree)).toContain(
      "Microphone permission was denied. Allow microphone access in your browser, or type your question."
    );
    const alerts = findAll(tree, (node) => node.props.role === "alert");
    expect(alerts).toHaveLength(1);
    expect(micButton(tree).props["aria-label"]).toBe("Ask by voice");
    expect(treeText(tree)).not.toContain("Listening...");
  });

  it("stays silent when recognition ends by abort", () => {
    installWindow({ SpeechRecognition: FakeRecognition });
    mockAskFetch();
    let tree = harnessRender();
    micButton(tree).props.onClick();
    FakeRecognition.instances[0].onerror({ error: "aborted" });
    tree = harnessRender();
    expect(findAll(tree, (node) => node.props.role === "alert")).toHaveLength(0);
    expect(micButton(tree).props["aria-label"]).toBe("Ask by voice");
  });

  it("tap again cancels listening without an error", () => {
    installWindow({ SpeechRecognition: FakeRecognition });
    mockAskFetch();
    let tree = harnessRender();
    micButton(tree).props.onClick();
    const recognition = FakeRecognition.instances[0];
    tree = harnessRender();
    micButton(tree).props.onClick();
    expect(recognition.abortCalls).toBe(1);
    tree = harnessRender();
    expect(micButton(tree).props["aria-label"]).toBe("Ask by voice");
    expect(micButton(tree).props["aria-pressed"]).toBe(false);
    expect(treeText(tree)).not.toContain("Listening...");
    expect(findAll(tree, (node) => node.props.role === "alert")).toHaveLength(0);
  });

  it("ignores results and errors from a stale recognition instance", async () => {
    installWindow({ SpeechRecognition: FakeRecognition });
    const fetchMock = mockAskFetch();
    let tree = harnessRender();
    micButton(tree).props.onClick();
    const stale = FakeRecognition.instances[0];
    tree = harnessRender();
    micButton(tree).props.onClick();
    tree = harnessRender();
    micButton(tree).props.onClick();
    expect(FakeRecognition.instances).toHaveLength(2);
    stale.onresult({
      resultIndex: 0,
      results: [speechResult("stale question", true)]
    });
    stale.onerror({ error: "network" });
    await flushMicrotasks();
    expect(fetchMock).not.toHaveBeenCalled();
    tree = harnessRender();
    expect(askInput(tree).props.value).toBe("");
    expect(findAll(tree, (node) => node.props.role === "alert")).toHaveLength(0);
    expect(micButton(tree).props["aria-label"]).toBe("Stop listening");
  });

  it("aborts recognition on unmount and on manual submit", async () => {
    installWindow({ SpeechRecognition: FakeRecognition });
    const fetchMock = mockAskFetch();
    let tree = harnessRender();
    const cleanup = harness.effects[0]();
    micButton(tree).props.onClick();
    const first = FakeRecognition.instances[0];
    cleanup();
    expect(first.abortCalls).toBe(1);

    resetHarness();
    FakeRecognition.instances = [];
    tree = harnessRender();
    micButton(tree).props.onClick();
    const second = FakeRecognition.instances[0];
    second.onresult({
      resultIndex: 0,
      results: [speechResult("How many sixes so far?", false)]
    });
    tree = harnessRender();
    const form = findAll(tree, (node) => node.type === "form")[0];
    let prevented = false;
    form.props.onSubmit({
      preventDefault() {
        prevented = true;
      }
    });
    await flushMicrotasks();
    expect(prevented).toBe(true);
    expect(second.abortCalls).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      question: "How many sixes so far?"
    });
  });

  it("reports a generic voice error when recognition cannot start", () => {
    installWindow({ SpeechRecognition: FakeRecognition });
    mockAskFetch();
    FakeRecognition.startError = new Error("start failed");
    let tree = harnessRender();
    micButton(tree).props.onClick();
    tree = harnessRender();
    expect(treeText(tree)).toContain(
      "Voice input stopped unexpectedly. Try again, or type your question."
    );
    expect(micButton(tree).props["aria-label"]).toBe("Ask by voice");

    resetHarness();
    FakeRecognition.instances = [];
    FakeRecognition.startError = null;
    FakeRecognition.constructError = new Error("construct failed");
    tree = harnessRender();
    micButton(tree).props.onClick();
    tree = harnessRender();
    expect(treeText(tree)).toContain(
      "Voice input stopped unexpectedly. Try again, or type your question."
    );
  });

  it("clears listening when recognition ends on its own", () => {
    installWindow({ SpeechRecognition: FakeRecognition });
    mockAskFetch();
    let tree = harnessRender();
    micButton(tree).props.onClick();
    FakeRecognition.instances[0].onend();
    tree = harnessRender();
    expect(micButton(tree).props["aria-label"]).toBe("Ask by voice");
    expect(treeText(tree)).not.toContain("Listening...");
    expect(findAll(tree, (node) => node.props.role === "alert")).toHaveLength(0);
  });
});
