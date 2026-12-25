import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ProfileView, {
  ProfileCard,
  formatJoinedDate,
  formatPercent,
  resultLabel
} from "../client/src/components/ProfileView.jsx";
import { aggregateUserStats } from "../server/src/services/user-stats.js";

globalThis.React = React;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function read(rel) {
  return readFileSync(path.join(root, rel), "utf8");
}

const user = { id: "user-hero", name: "Hero Fan", totalPoints: 81 };

const seededStats = aggregateUserStats({
  user: {
    _id: "user-hero",
    name: "Hero Fan",
    totalPoints: 81,
    createdAt: new Date(Date.UTC(2026, 11, 1, 10, 0))
  },
  predictions: [
    {
      _id: "p1",
      matchId: "demo",
      matchNumber: 1,
      innings: 1,
      over: 3,
      bucket: "0-5",
      runsScored: 4,
      points: 10,
      status: "scored",
      createdAt: new Date(Date.UTC(2026, 11, 20, 10, 1))
    },
    {
      _id: "p2",
      matchId: "demo",
      matchNumber: 1,
      innings: 1,
      over: 4,
      bucket: "0-5",
      runsScored: 8,
      points: 3,
      status: "scored",
      createdAt: new Date(Date.UTC(2026, 11, 20, 10, 2))
    },
    {
      _id: "p3",
      matchId: "demo",
      matchNumber: 1,
      innings: 2,
      over: 5,
      bucket: "11+",
      runsScored: null,
      points: 0,
      status: "open",
      createdAt: new Date(Date.UTC(2026, 11, 20, 10, 3))
    }
  ],
  captainPicks: [
    {
      _id: "c1",
      matchId: "demo",
      matchNumber: 1,
      dayKey: "2026-12-20",
      player: "Aarav Shah",
      teamCode: "MUM",
      status: "scored",
      captainRuns: 45,
      captainWickets: 0,
      bonusPoints: 45,
      scoredAt: new Date(Date.UTC(2026, 11, 20, 14, 0)),
      createdAt: new Date(Date.UTC(2026, 11, 20, 9, 0))
    },
    {
      _id: "c2",
      matchId: "demo",
      matchNumber: 2,
      dayKey: "2026-12-20",
      player: "Kabir Singh",
      teamCode: "DEL",
      status: "open",
      captainRuns: null,
      captainWickets: null,
      bonusPoints: null,
      scoredAt: null,
      createdAt: new Date(Date.UTC(2026, 11, 20, 9, 30))
    }
  ],
  chatMessages: 7,
  rank: 2
});

const emptyStats = aggregateUserStats({
  user: {
    _id: "user-new",
    name: "New Fan",
    totalPoints: 0,
    createdAt: new Date(Date.UTC(2026, 11, 22, 10, 0))
  },
  predictions: [],
  captainPicks: [],
  chatMessages: 0,
  rank: 9
});

function renderCard(overrides = {}) {
  return renderToStaticMarkup(
    React.createElement(ProfileCard, {
      user,
      stats: seededStats,
      loading: false,
      error: "",
      onRetry: () => {},
      onSignIn: () => {},
      onSignOut: () => {},
      onClose: () => {},
      ...overrides
    })
  );
}

describe("profile helpers", () => {
  it("formats percents, joined dates and result labels honestly", () => {
    expect(formatPercent(null)).toBe("—");
    expect(formatPercent(undefined)).toBe("—");
    expect(formatPercent(42.9)).toBe("42.9%");
    expect(formatPercent(50)).toBe("50.0%");
    expect(formatJoinedDate("2026-12-01T10:00:00.000Z")).toBe("1 Dec 2026");
    expect(formatJoinedDate(null)).toBeNull();
    expect(formatJoinedDate("not-a-date")).toBeNull();
    expect(resultLabel("exact")).toBe("Exact");
    expect(resultLabel("adjacent")).toBe("Adjacent");
    expect(resultLabel("miss")).toBe("Miss");
    expect(resultLabel("voided")).toBe("Voided");
    expect(resultLabel("pending")).toBe("Pending");
  });
});

describe("ProfileCard SSR", () => {
  it("renders hero, chips, tiles and both histories from seeded stats", () => {
    const html = renderCard();
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-labelledby="profile-title"');
    expect(html).toContain("Your profile");
    expect(html).toContain("Hero Fan");
    expect(html).toContain("Joined 1 Dec 2026");
    expect(html).toContain(">81</span>");
    expect(html).toContain("Rank #2");
    expect(html).toContain("50.0%");
    expect(html).toContain("Exact accuracy");
    expect(html).toContain("100.0%");
    expect(html).toContain("Scoring rate");
    expect(html).toContain("Current streak");
    expect(html).toContain("Best streak");
    expect(html).toContain("Predictions made");
    expect(html).toContain("Captain bonus");
    expect(html).toContain("Chat messages");
    expect(html).toContain("Recent predictions");
    expect(html).toContain("Over 5 · 2nd innings · Match 1");
    expect(html).toContain("Picked 11+ · Waiting for the over to finish");
    expect(html).toContain("Over 4 · 1st innings · Match 1");
    expect(html).toContain("Picked 0-5 · Actual 6-10 (8 runs)");
    expect(html).toContain("+3 pts");
    expect(html).toContain("+10 pts");
    expect(html).toContain("Captain history");
    expect(html).toContain("Aarav Shah · MUM");
    expect(html).toContain("45 runs · 0 wickets");
    expect(html).toContain("+45 bonus");
    expect(html).toContain("Kabir Singh · DEL");
    expect(html).toContain("Waiting for the match to finish");
    expect(html).toContain(">Sign out</button>");
    expect(html).toContain('aria-label="Close profile"');
  });

  it("renders honest empty states and null accuracy for a new fan", () => {
    const html = renderCard({
      user: { id: "user-new", name: "New Fan", totalPoints: 0 },
      stats: emptyStats
    });
    expect(html).toContain("New Fan");
    expect(html).toContain(">0</span>");
    expect(html).toContain("Rank #9");
    expect(html).toContain("—");
    expect(html).toContain("No predictions yet.");
    expect(html).toContain("No captain picks yet.");
    expect(html).not.toContain("profile-history-row");
  });

  it("renders a guest sign-in prompt with no fake stats", () => {
    const html = renderCard({ user: null, stats: null });
    expect(html).toContain("Sign in to see your profile");
    expect(html).toContain("Nothing is tracked for guests.");
    expect(html).toContain(">Sign in</button>");
    expect(html).not.toContain("Rank #");
    expect(html).not.toContain("Exact accuracy");
    expect(html).not.toContain("Recent predictions");
    expect(html).not.toContain("Sign out");
  });

  it("renders loading and error states with a retry target", () => {
    const loading = renderCard({ stats: null, loading: true });
    expect(loading).toContain("Loading your profile...");
    expect(loading).toContain('aria-busy="true"');

    const failed = renderCard({
      stats: null,
      error: "Your profile could not load. Try again."
    });
    expect(failed).toContain('role="alert"');
    expect(failed).toContain("Your profile could not load. Try again.");
    expect(failed).toContain(">Try again</button>");

    const expired = renderCard({
      stats: null,
      error: "Your session has expired. Sign in again to see your profile.",
      showSignIn: true
    });
    expect(expired).toContain("Your session has expired.");
    expect(expired).toContain(">Sign in</button>");
  });

  it("renders through the container with initial stats and no fetch", () => {
    const html = renderToStaticMarkup(
      React.createElement(ProfileView, {
        user,
        token: "token",
        initialStats: seededStats,
        onClose: () => {},
        onSignIn: () => {},
        onSignOut: () => {}
      })
    );
    expect(html).toContain("Hero Fan");
    expect(html).toContain("Rank #2");
  });
});

describe("profile wiring", () => {
  const appSource = read("client/src/App.jsx");
  const profileSource = read("client/src/components/ProfileView.jsx");
  const styles = read("client/src/styles.css");

  it("opens from the header avatar and name without touching tab panels", () => {
    expect(appSource).toContain('import ProfileView from "./components/ProfileView.jsx";');
    expect(appSource).toContain("profile-entry-btn");
    expect(appSource).toContain('t(lang, "profile.openAria", { name: user.name })');
    expect(appSource).toContain("onClick={() => setProfileOpen(true)}");
    expect(appSource).toContain("<ProfileView");
    for (const id of ["live", "scorecard", "stats", "predict", "chat"]) {
      expect(appSource).toContain(`hidden={activeTab !== "${id}"}`);
    }
    expect(appSource).toContain("new WebSocket");
    expect(appSource).toContain('>{t(lang, "auth.signIn")}</button>');
    expect(appSource).toContain("topbar-signout");
  });

  it("fetches only the signed-in stats endpoint with the bearer token", () => {
    expect(profileSource).toContain('fetch("/api/users/me/stats"');
    expect(profileSource).toContain("Authorization: `Bearer ${token}`");
    expect(profileSource).toContain("if (!user || !token) return undefined;");
    expect(profileSource).toContain("Escape");
  });

  it("keeps 48px targets, token colours and a 390px-safe sheet", () => {
    expect(styles).toContain(".profile-entry-btn { min-height: 48px; min-width: 48px;");
    expect(styles).toContain(".profile-close-btn { min-height: 48px; min-width: 48px;");
    expect(styles).toContain(".profile-primary-btn { min-height: 52px; min-width: 48px;");
    expect(styles).toContain(".profile-signout-btn { width: 100%; min-height: 52px; min-width: 48px;");
    expect(styles).toContain(".profile-sheet { background: var(--card);");
    expect(styles).toContain("overflow-x: hidden");
    expect(styles).toContain(".profile-hero { margin-top: 20px; background: var(--ink);");
    expect(styles).toContain(".profile-points-value { font-family: \"Barlow Condensed\", sans-serif;");
    expect(styles).toContain(".profile-entry-btn.guest { display: none; }");
    expect(styles).toContain(".topbar-signout { display: none; }");
    expect(profileSource).not.toMatch(/linear-gradient|radial-gradient/);
    expect(profileSource).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
  });
});
