import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createApp } from "../server/src/app.js";
import { config } from "../server/src/config.js";
import { connectDb, disconnectDb } from "../server/src/db.js";
import { signToken } from "../server/src/middleware/auth.js";
import { CaptainPick, ChatMessage, Prediction, User } from "../server/src/models.js";
import {
  aggregateUserStats,
  predictionResult
} from "../server/src/services/user-stats.js";
import {
  ProfileCard,
  formatJoinedDate,
  formatPercent
} from "../client/src/components/ProfileView.jsx";

globalThis.React = React;

const app = createApp();
const baseUser = {
  _id: "adv-user",
  name: "Adversarial Fan",
  totalPoints: 0,
  createdAt: new Date(Date.UTC(2026, 0, 1))
};

function pred(index, bucket, runsScored, points, status = "scored", createdAt = null) {
  return {
    _id: `p-${String(index).padStart(3, "0")}`,
    matchId: "demo",
    matchNumber: 1,
    innings: 1,
    over: index,
    bucket,
    runsScored,
    points,
    status,
    createdAt: createdAt || new Date(Date.UTC(2026, 11, 20, 10, 0) + index * 60000)
  };
}

function win(index) {
  return pred(index, "0-5", 4, 10);
}

function loss(index) {
  return pred(index, "0-5", 14, 0);
}

function statsFor(predictions, extra = {}) {
  return aggregateUserStats({
    user: baseUser,
    predictions,
    captainPicks: [],
    chatMessages: 0,
    rank: null,
    ...extra
  });
}

describe("bucket classification edges", () => {
  it("classifies every bucket against 0, 5, 6, 10, 11 and 36 runs", () => {
    const table = [
      ["0-5", 0, "exact"], ["0-5", 5, "exact"], ["0-5", 6, "adjacent"],
      ["0-5", 10, "adjacent"], ["0-5", 11, "miss"], ["0-5", 36, "miss"],
      ["6-10", 0, "adjacent"], ["6-10", 5, "adjacent"], ["6-10", 6, "exact"],
      ["6-10", 10, "exact"], ["6-10", 11, "adjacent"], ["6-10", 36, "adjacent"],
      ["11+", 0, "miss"], ["11+", 5, "miss"], ["11+", 6, "adjacent"],
      ["11+", 10, "adjacent"], ["11+", 11, "exact"], ["11+", 36, "exact"]
    ];
    for (const [bucket, runs, expected] of table) {
      expect(predictionResult(pred(1, bucket, runs, 0)), `${bucket} vs ${runs}`).toBe(expected);
    }
  });

  it("treats scored-with-null-runs as voided and open or locked as pending even with runs present", () => {
    expect(predictionResult(pred(1, "0-5", null, 0, "scored"))).toBe("voided");
    expect(predictionResult(pred(2, "0-5", 4, 10, "open"))).toBe("pending");
    expect(predictionResult(pred(3, "0-5", 4, 10, "locked"))).toBe("pending");
    expect(predictionResult(null)).toBe("pending");
    expect(predictionResult(undefined)).toBe("pending");
  });
});

describe("streak attacks", () => {
  it("gives zero streaks and zero rates for all misses", () => {
    const stats = statsFor([loss(1), loss(2), loss(3), loss(4)]);
    expect(stats.predictions).toEqual({
      made: 4, scored: 4, pending: 0, voided: 0,
      exact: 0, adjacent: 0, miss: 4,
      accuracy: 0, scoringRate: 0,
      currentStreak: 0, bestStreak: 0, pointsEarned: 0
    });
  });

  it("caps alternating win-loss at streak one and ends on the last result", () => {
    const endingWin = statsFor([win(1), loss(2), win(3), loss(4), win(5)]);
    expect(endingWin.predictions.currentStreak).toBe(1);
    expect(endingWin.predictions.bestStreak).toBe(1);
    expect(endingWin.predictions.accuracy).toBe(60);
    const endingLoss = statsFor([win(1), loss(2), win(3), loss(4)]);
    expect(endingLoss.predictions.currentStreak).toBe(0);
    expect(endingLoss.predictions.bestStreak).toBe(1);
  });

  it("neither breaks nor extends a streak on interleaved voided and pending entries", () => {
    const stats = statsFor([
      win(1),
      win(2),
      pred(3, "6-10", null, 0, "scored"),
      pred(4, "0-5", null, 0, "open"),
      win(5),
      pred(6, "11+", null, 0, "locked"),
      pred(7, "6-10", null, 0, "scored"),
      loss(8),
      win(9)
    ]);
    expect(stats.predictions).toMatchObject({
      made: 9, scored: 5, pending: 2, voided: 2,
      exact: 4, adjacent: 0, miss: 1,
      accuracy: 80, scoringRate: 80,
      currentStreak: 1, bestStreak: 3, pointsEarned: 40
    });
  });

  it("keeps best streak from an earlier run and counts a fifty-long streak", () => {
    const earlier = statsFor([
      win(1), win(2), win(3), win(4), win(5), loss(6), win(7), win(8)
    ]);
    expect(earlier.predictions.currentStreak).toBe(2);
    expect(earlier.predictions.bestStreak).toBe(5);
    const long = statsFor(Array.from({ length: 50 }, (_, i) => win(i + 1)));
    expect(long.predictions.currentStreak).toBe(50);
    expect(long.predictions.bestStreak).toBe(50);
    expect(long.predictions.accuracy).toBe(100);
    expect(long.predictions.pointsEarned).toBe(500);
  });

  it("extends the streak on adjacent-only scoring while exact accuracy stays zero", () => {
    const stats = statsFor([
      pred(1, "0-5", 6, 3),
      pred(2, "11+", 10, 3),
      pred(3, "6-10", 5, 3)
    ]);
    expect(stats.predictions).toMatchObject({
      exact: 0, adjacent: 3, miss: 0,
      accuracy: 0, scoringRate: 100,
      currentStreak: 3, bestStreak: 3, pointsEarned: 9
    });
  });
});

describe("accuracy and denominator attacks", () => {
  it("rounds accuracy to one decimal across hand-checked fractions", () => {
    const cases = [
      [1, 2, 33.3], [2, 1, 66.7], [1, 5, 16.7], [5, 1, 83.3],
      [1, 15, 6.3], [3, 13, 18.8], [0, 5, 0], [5, 0, 100],
      [2, 5, 28.6], [7, 2, 77.8], [1, 7, 12.5]
    ];
    for (const [exactCount, missCount, expected] of cases) {
      const predictions = [
        ...Array.from({ length: exactCount }, (_, i) => win(i + 1)),
        ...Array.from({ length: missCount }, (_, i) => loss(exactCount + i + 1))
      ];
      const stats = statsFor(predictions);
      expect(stats.predictions.scored, `${exactCount}/${exactCount + missCount}`).toBe(exactCount + missCount);
      expect(stats.predictions.accuracy, `${exactCount}/${exactCount + missCount}`).toBe(expected);
    }
  });

  it("returns null rates when nothing is scored, however many voided or pending exist", () => {
    const stats = statsFor([
      pred(1, "0-5", null, 0, "scored"),
      pred(2, "0-5", null, 0, "scored"),
      pred(3, "0-5", null, 0, "open"),
      pred(4, "0-5", null, 0, "locked")
    ]);
    expect(stats.predictions).toMatchObject({
      made: 4, scored: 0, pending: 2, voided: 2,
      accuracy: null, scoringRate: null, currentStreak: 0, bestStreak: 0
    });
  });

  it("excludes voided and pending from the denominator but counts misses in it", () => {
    const stats = statsFor([
      win(1),
      pred(2, "0-5", 8, 3),
      loss(3),
      pred(4, "6-10", null, 0, "scored"),
      pred(5, "6-10", null, 0, "scored"),
      pred(6, "6-10", null, 0, "scored"),
      pred(7, "6-10", null, 0, "open"),
      pred(8, "6-10", null, 0, "locked")
    ]);
    expect(stats.predictions).toMatchObject({
      made: 8, scored: 3, pending: 2, voided: 3,
      exact: 1, adjacent: 1, miss: 1,
      accuracy: 33.3, scoringRate: 66.7, pointsEarned: 13
    });
  });

  it("ignores points stored on voided and pending entries", () => {
    const stats = statsFor([
      win(1),
      pred(2, "6-10", null, 10, "scored"),
      pred(3, "0-5", 4, 10, "open"),
      loss(4)
    ]);
    expect(stats.predictions.pointsEarned).toBe(10);
    expect(stats.predictions.currentStreak).toBe(0);
    expect(stats.predictions.bestStreak).toBe(1);
    const voidedRow = stats.recentPredictions.find((entry) => entry.id === "p-002");
    expect(voidedRow).toMatchObject({ result: "voided", actualBucket: null, runsScored: null });
  });
});

describe("ordering and recent-history attacks", () => {
  it("breaks same-createdAt ties by id regardless of input order", () => {
    const sameTime = new Date(Date.UTC(2026, 11, 20, 10, 0));
    const a = { ...loss(1), _id: "p-a", createdAt: sameTime };
    const b = { ...win(2), _id: "p-b", createdAt: sameTime };
    const c = { ...win(3), _id: "p-c", createdAt: sameTime };
    for (const input of [[a, b, c], [c, a, b], [b, c, a]]) {
      const stats = statsFor(input);
      expect(stats.recentPredictions.map((entry) => entry.id)).toEqual(["p-c", "p-b", "p-a"]);
      expect(stats.predictions.currentStreak).toBe(2);
      expect(stats.predictions.bestStreak).toBe(2);
    }
  });

  it("sorts missing or invalid createdAt as oldest", () => {
    const noDate = { ...win(1), _id: "p-nodate" };
    delete noDate.createdAt;
    const badDate = { ...win(2), _id: "p-baddate", createdAt: "not-a-date" };
    const dated = win(3);
    const stats = statsFor([dated, badDate, noDate]);
    expect(stats.recentPredictions[0].id).toBe("p-003");
    expect(stats.recentPredictions.map((entry) => entry.id).sort()).toEqual([
      "p-003", "p-baddate", "p-nodate"
    ]);
    expect(stats.predictions.made).toBe(3);
  });

  it("caps predictions and captain history at the newest twenty", () => {
    const predictions = Array.from({ length: 21 }, (_, i) => win(i + 1));
    const captainPicks = Array.from({ length: 25 }, (_, i) => ({
      _id: `c-${String(i + 1).padStart(2, "0")}`,
      matchId: "demo",
      matchNumber: i + 1,
      dayKey: "2026-12-20",
      player: `Player ${i + 1}`,
      teamCode: "MUM",
      status: "open",
      captainRuns: null,
      captainWickets: null,
      bonusPoints: null,
      scoredAt: null,
      createdAt: new Date(Date.UTC(2026, 11, 20, 9, 0) + (i + 1) * 60000)
    }));
    const stats = statsFor(predictions, { captainPicks });
    expect(stats.recentPredictions).toHaveLength(20);
    expect(stats.recentPredictions[0].id).toBe("p-021");
    expect(stats.recentPredictions[19].id).toBe("p-002");
    expect(stats.recentCaptainPicks).toHaveLength(20);
    expect(stats.recentCaptainPicks[0].id).toBe("c-25");
    expect(stats.recentCaptainPicks[19].id).toBe("c-06");
    const exact20 = statsFor(Array.from({ length: 20 }, (_, i) => win(i + 1)));
    expect(exact20.recentPredictions).toHaveLength(20);
    expect(exact20.recentPredictions[19].id).toBe("p-001");
  });
});

describe("captain, chat and reconciliation attacks", () => {
  it("sums only scored captain bonus, treating scored zero and missing bonus as zero", () => {
    const pick = (index, status, bonusPoints) => ({
      _id: `c-${index}`,
      matchId: "demo",
      matchNumber: index,
      dayKey: "2026-12-20",
      player: `Player ${index}`,
      teamCode: "MUM",
      status,
      captainRuns: status === "scored" ? 20 : null,
      captainWickets: status === "scored" ? 1 : null,
      bonusPoints,
      scoredAt: status === "scored" ? new Date() : null,
      createdAt: new Date(Date.UTC(2026, 11, 20, 9, index))
    });
    const stats = statsFor([], {
      captainPicks: [
        pick(1, "scored", 45),
        pick(2, "scored", 0),
        pick(3, "scored", null),
        pick(4, "open", 999),
        pick(5, "open", null)
      ]
    });
    expect(stats.captain).toEqual({ picks: 5, scored: 3, pending: 2, bonusPoints: 45 });
    expect(stats.predictions.accuracy).toBeNull();
    expect(stats.predictions.made).toBe(0);
  });

  it("reconciles prediction points plus captain bonus against total points", () => {
    const stats = aggregateUserStats({
      user: { ...baseUser, totalPoints: 68 },
      predictions: [win(1), pred(2, "0-5", 8, 3), loss(3), win(4)],
      captainPicks: [
        {
          _id: "c-1", matchId: "demo", matchNumber: 1, dayKey: "2026-12-20",
          player: "Aarav Shah", teamCode: "MUM", status: "scored",
          captainRuns: 45, captainWickets: 0, bonusPoints: 45,
          scoredAt: new Date(), createdAt: new Date(Date.UTC(2026, 11, 20, 9, 1))
        },
        {
          _id: "c-2", matchId: "demo", matchNumber: 2, dayKey: "2026-12-20",
          player: "Kabir Singh", teamCode: "DEL", status: "scored",
          captainRuns: 0, captainWickets: 0, bonusPoints: 0,
          scoredAt: new Date(), createdAt: new Date(Date.UTC(2026, 11, 20, 9, 2))
        }
      ],
      chatMessages: 0,
      rank: 1
    });
    expect(stats.predictions.pointsEarned).toBe(23);
    expect(stats.captain.bonusPoints).toBe(45);
    expect(stats.predictions.pointsEarned + stats.captain.bonusPoints).toBe(stats.totalPoints);
  });

  it("keeps only-chat and empty histories at honest zeros with null accuracy", () => {
    const chatOnly = statsFor([], { chatMessages: 13 });
    expect(chatOnly.chatMessages).toBe(13);
    expect(chatOnly.predictions).toMatchObject({ made: 0, scored: 0, accuracy: null, scoringRate: null });
    expect(chatOnly.captain).toEqual({ picks: 0, scored: 0, pending: 0, bonusPoints: 0 });
    const empty = statsFor([]);
    expect(empty.totalPoints).toBe(0);
    expect(empty.rank).toBeNull();
    expect(empty.recentPredictions).toEqual([]);
    expect(empty.recentCaptainPicks).toEqual([]);
  });
});

describe("seeded invariant mixes", () => {
  it("holds made, scored, points, streak and recent invariants across seeded mixes", () => {
    const buckets = ["0-5", "6-10", "11+"];
    const bucketIndex = (runs) => (runs <= 5 ? 0 : runs <= 10 ? 1 : 2);
    for (const seed of [7, 12345, 987654]) {
      let state = seed;
      const next = () => {
        state = (state * 1103515245 + 12345) % 2147483648;
        return state / 2147483648;
      };
      const predictions = [];
      const expected = {
        scored: 0, pending: 0, voided: 0, exact: 0, adjacent: 0, miss: 0,
        pointsEarned: 0, currentStreak: 0, bestStreak: 0
      };
      let running = 0;
      for (let i = 1; i <= 120; i += 1) {
        const bucket = buckets[Math.floor(next() * 3)];
        const kind = next();
        if (kind < 0.15) {
          predictions.push(pred(i, bucket, null, 0, next() < 0.5 ? "open" : "locked"));
          expected.pending += 1;
        } else if (kind < 0.3) {
          predictions.push(pred(i, bucket, null, 0, "scored"));
          expected.voided += 1;
        } else {
          const runs = Math.floor(next() * 22);
          const distance = Math.abs(buckets.indexOf(bucket) - bucketIndex(runs));
          const points = distance === 0 ? 10 : distance === 1 ? 3 : 0;
          predictions.push(pred(i, bucket, runs, points));
          expected.scored += 1;
          if (distance === 0) expected.exact += 1;
          if (distance === 1) expected.adjacent += 1;
          if (distance > 1) expected.miss += 1;
          expected.pointsEarned += points;
          running = points > 0 ? running + 1 : 0;
          expected.bestStreak = Math.max(expected.bestStreak, running);
        }
      }
      expected.currentStreak = running;
      const stats = statsFor([...predictions].reverse());
      expect(stats.predictions.made).toBe(120);
      expect(stats.predictions.made).toBe(
        stats.predictions.scored + stats.predictions.pending + stats.predictions.voided
      );
      expect(stats.predictions.scored).toBe(
        stats.predictions.exact + stats.predictions.adjacent + stats.predictions.miss
      );
      expect(stats.predictions).toMatchObject(expected);
      const expectedAccuracy = Math.round((expected.exact / expected.scored) * 1000) / 10;
      expect(Math.abs(stats.predictions.accuracy - expectedAccuracy)).toBeLessThanOrEqual(0.1);
      expect(stats.predictions.accuracy).toBeGreaterThanOrEqual(0);
      expect(stats.predictions.accuracy).toBeLessThanOrEqual(100);
      expect(stats.recentPredictions).toHaveLength(20);
      expect(stats.recentPredictions.map((entry) => entry.id)).toEqual(
        predictions.slice(-20).reverse().map((entry) => entry._id)
      );
    }
  });
});

describe("malformed stored documents", () => {
  it("survives missing runsScored, points and status fields without inventing points", () => {
    const noRuns = { ...pred(1, "0-5", 4, 10) };
    delete noRuns.runsScored;
    const noPoints = { ...win(2) };
    delete noPoints.points;
    const noStatus = { ...pred(3, "0-5", 4, 10) };
    delete noStatus.status;
    const stats = statsFor([noRuns, noPoints, noStatus]);
    expect(stats.predictions).toMatchObject({
      made: 3, scored: 1, pending: 1, voided: 1, exact: 1, pointsEarned: 0
    });
    expect(stats.predictions.accuracy).toBe(100);
  });

  it("DEFECT low: an unknown or missing bucket must not classify as adjacent", () => {
    expect(predictionResult(pred(1, "bogus", 3, 0))).toBe("miss");
    const missingBucket = { ...pred(2, "0-5", 3, 0) };
    delete missingBucket.bucket;
    expect(predictionResult(missingBucket)).toBe("miss");
    const stats = statsFor([pred(1, "bogus", 3, 3)]);
    expect(stats.predictions.adjacent).toBe(0);
    expect(stats.predictions.scoringRate).toBe(0);
  });

  it("DEFECT low: string-typed stored points must sum numerically, not concatenate", () => {
    const stats = statsFor([
      { ...win(1), points: "10" },
      { ...pred(2, "0-5", 8, 3), points: "3" }
    ], {
      captainPicks: [{
        _id: "c-1", matchId: "demo", matchNumber: 1, dayKey: "2026-12-20",
        player: "Aarav Shah", teamCode: "MUM", status: "scored",
        captainRuns: 45, captainWickets: 0, bonusPoints: "45",
        scoredAt: new Date(), createdAt: new Date(Date.UTC(2026, 11, 20, 9, 1))
      }]
    });
    expect(stats.predictions.pointsEarned).toBe(13);
    expect(stats.captain.bonusPoints).toBe(45);
  });
});

describe("profile client attacks", () => {
  const clientUser = { id: "adv-user", name: "Adversarial Fan", totalPoints: 0 };
  const noop = () => {};

  function render(stats, user = clientUser) {
    return renderToStaticMarkup(
      React.createElement(ProfileCard, {
        user, stats, loading: false, error: "",
        onRetry: noop, onSignIn: noop, onSignOut: noop, onClose: noop
      })
    );
  }

  it("escapes hostile names and player strings and renders voided and zero-bonus rows honestly", () => {
    const html = render({
      user: { id: "adv-user", name: "<script>alert(1)</script>", joinedAt: "2026-01-01T10:00:00.000Z" },
      totalPoints: 0,
      rank: null,
      predictions: {
        made: 1, scored: 0, pending: 0, voided: 1, exact: 0, adjacent: 0, miss: 0,
        accuracy: null, scoringRate: null, currentStreak: 0, bestStreak: 0, pointsEarned: 0
      },
      captain: { picks: 1, scored: 1, pending: 0, bonusPoints: 0 },
      chatMessages: 0,
      recentPredictions: [{
        id: "p-1", matchId: "demo", matchNumber: 1, innings: 1, over: 9,
        bucket: "6-10", actualBucket: null, runsScored: null, points: 0,
        status: "scored", result: "voided", createdAt: "2026-12-20T10:00:00.000Z"
      }],
      recentCaptainPicks: [{
        id: "c-1", matchId: "demo", matchNumber: 1, dayKey: "2026-12-20",
        player: "<img src=x onerror=alert(1)>", teamCode: "MUM", status: "scored",
        captainRuns: 0, captainWickets: 1, bonusPoints: 0,
        scoredAt: "2026-12-20T14:00:00.000Z", createdAt: "2026-12-20T09:00:00.000Z"
      }]
    });
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("Rank —");
    expect(html).toContain("Voided");
    expect(html).toContain("Over did not start, no points");
    expect(html).toContain("0 runs · 1 wicket");
    expect(html).toContain("+0 bonus");
    expect(html).not.toContain("+0 pts");
  });

  it("formats joined dates on the IST boundary", () => {
    expect(formatJoinedDate("2026-12-01T18:29:00.000Z")).toBe("1 Dec 2026");
    expect(formatJoinedDate("2026-12-01T18:30:00.000Z")).toBe("2 Dec 2026");
    expect(formatJoinedDate("2026-12-01T20:00:00.000Z")).toBe("2 Dec 2026");
  });

  it("DEFECT low: non-finite percents must render as the honest dash", () => {
    expect(formatPercent(Number.NaN)).toBe("—");
    expect(formatPercent(Number.POSITIVE_INFINITY)).toBe("—");
  });

  it("DEFECT low: a stats payload missing predictions and captain must not crash the sheet", () => {
    const html = render({
      user: { id: "adv-user", name: "Adversarial Fan", joinedAt: null },
      totalPoints: 5,
      rank: 1,
      chatMessages: 0,
      recentPredictions: [],
      recentCaptainPicks: []
    });
    expect(html).toContain("Rank #1");
    expect(html).toContain(">5</span>");
  });
});

describe("GET /api/users/me/stats adversarial API", () => {
  let top;
  let tieEarly;
  let tieLate;
  let captainOnly;
  let manyFan;
  let chatOnly;
  let emptyFan;

  beforeAll(async () => {
    await connectDb(process.env.TEST_MONGODB_URI || "");
    await Promise.all([
      User.deleteMany({}),
      Prediction.deleteMany({}),
      CaptainPick.deleteMany({}),
      ChatMessage.deleteMany({})
    ]);
    const joined = (day) => new Date(Date.UTC(2026, 0, day, 10, 0));
    const users = await User.insertMany([
      { name: "Top Fan", email: "adv-top@example.com", passwordHash: "unused", totalPoints: 100, createdAt: joined(1), updatedAt: joined(1) },
      { name: "Tie Early", email: "adv-tie-early@example.com", passwordHash: "unused", totalPoints: 50, createdAt: joined(2), updatedAt: joined(2) },
      { name: "Tie Late", email: "adv-tie-late@example.com", passwordHash: "unused", totalPoints: 50, createdAt: joined(3), updatedAt: joined(3) },
      { name: "Captain Only", email: "adv-captain@example.com", passwordHash: "unused", totalPoints: 30, createdAt: joined(4), updatedAt: joined(4) },
      { name: "Many Fan", email: "adv-many@example.com", passwordHash: "unused", totalPoints: 0, createdAt: joined(5), updatedAt: joined(5) },
      { name: "Chat Only", email: "adv-chat@example.com", passwordHash: "unused", totalPoints: 0, createdAt: joined(6), updatedAt: joined(6) },
      { name: "Empty Fan", email: "adv-empty@example.com", passwordHash: "unused", totalPoints: 0, createdAt: joined(7), updatedAt: joined(7) }
    ]);
    [top, tieEarly, tieLate, captainOnly, manyFan, chatOnly, emptyFan] = users;
    await Prediction.insertMany([
      {
        userId: tieEarly._id, matchId: "demo", matchNumber: 1, innings: 1, over: 1,
        bucket: "0-5", runsScored: 4, points: 10, status: "scored",
        createdAt: new Date(Date.UTC(2026, 11, 20, 10, 1)), updatedAt: new Date(Date.UTC(2026, 11, 20, 10, 1))
      },
      {
        userId: tieLate._id, matchId: "demo", matchNumber: 1, innings: 1, over: 1,
        bucket: "11+", runsScored: 15, points: 10, status: "scored",
        createdAt: new Date(Date.UTC(2026, 11, 20, 10, 1)), updatedAt: new Date(Date.UTC(2026, 11, 20, 10, 1))
      },
      ...Array.from({ length: 25 }, (_, i) => ({
        userId: manyFan._id, matchId: "demo", matchNumber: 1, innings: 1, over: i + 1,
        bucket: "0-5", runsScored: null, points: 0, status: "open",
        createdAt: new Date(Date.UTC(2026, 11, 20, 10, 0) + (i + 1) * 60000),
        updatedAt: new Date(Date.UTC(2026, 11, 20, 10, 0) + (i + 1) * 60000)
      }))
    ]);
    await CaptainPick.insertMany([
      {
        userId: tieEarly._id, matchId: "demo", matchNumber: 1, dayKey: "2026-12-20",
        player: "Early Captain", teamCode: "MUM", status: "scored",
        captainRuns: 40, captainWickets: 0, bonusPoints: 40, scoredAt: new Date()
      },
      {
        userId: tieLate._id, matchId: "demo", matchNumber: 1, dayKey: "2026-12-20",
        player: "Rival Captain Secret", teamCode: "DEL", status: "scored",
        captainRuns: 40, captainWickets: 0, bonusPoints: 40, scoredAt: new Date()
      },
      {
        userId: captainOnly._id, matchId: "demo", matchNumber: 1, dayKey: "2026-12-20",
        player: "Solo Captain", teamCode: "MUM", status: "scored",
        captainRuns: 10, captainWickets: 1, bonusPoints: 30, scoredAt: new Date()
      },
      {
        userId: captainOnly._id, matchId: "demo", matchNumber: 2, dayKey: "2026-12-21",
        player: "Next Captain", teamCode: "DEL", status: "open"
      }
    ]);
    await ChatMessage.insertMany([
      { matchId: "demo", userId: tieEarly._id, name: "Tie Early", text: "early one" },
      { matchId: "demo", userId: tieLate._id, name: "Tie Late", text: "late one" },
      { matchId: "demo", userId: tieLate._id, name: "Tie Late", text: "late two" },
      ...Array.from({ length: 4 }, (_, i) => ({
        matchId: "demo", userId: chatOnly._id, name: "Chat Only", text: `chat ${i + 1}`
      }))
    ]);
  }, 180000);

  afterAll(async () => {
    await disconnectDb();
  }, 60000);

  it("rejects guest, forged, expired, wrong-secret, deleted-user and query-token access", async () => {
    const ghost = await User.create({
      name: "Ghost Fan", email: "adv-ghost@example.com", passwordHash: "unused", totalPoints: 999
    });
    const ghostToken = signToken(ghost);
    await User.deleteOne({ _id: ghost._id });
    const expired = jwt.sign(
      { sub: tieEarly._id.toString(), role: "fan", name: "Tie Early" },
      config.jwtSecret,
      { expiresIn: -60 }
    );
    const wrongSecret = jwt.sign(
      { sub: tieEarly._id.toString(), role: "admin", name: "Tie Early" },
      "attacker-controlled-secret-value",
      { expiresIn: "1h" }
    );
    const noneHeader = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
    const nonePayload = Buffer.from(JSON.stringify({
      sub: tieEarly._id.toString(), role: "admin", name: "Tie Early"
    })).toString("base64url");
    const attempts = [
      request(app).get("/api/users/me/stats"),
      request(app).get("/api/users/me/stats").set("Authorization", "Bearer not-a-token"),
      request(app).get("/api/users/me/stats").set("Authorization", `Bearer ${expired}`),
      request(app).get("/api/users/me/stats").set("Authorization", `Bearer ${wrongSecret}`),
      request(app).get("/api/users/me/stats").set("Authorization", `Bearer ${noneHeader}.${nonePayload}.`),
      request(app).get("/api/users/me/stats").set("Authorization", `Bearer ${ghostToken}`),
      request(app).get(`/api/users/me/stats?token=${signToken(tieEarly)}`),
      request(app).get("/api/users/me/stats").set("Authorization", signToken(tieEarly))
    ];
    for (const attempt of attempts) {
      const res = await attempt;
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe("UNAUTHORIZED");
      expect(JSON.stringify(res.body)).not.toContain("Tie Early");
    }
  });

  it("ignores user-id injection in query and headers and exposes no by-id route", async () => {
    const token = signToken(tieEarly);
    const injected = await request(app)
      .get(`/api/users/me/stats?userId=${tieLate._id}&id=${tieLate._id}&limit=100`)
      .set("Authorization", `Bearer ${token}`)
      .set("x-user-id", tieLate._id.toString());
    expect(injected.status).toBe(200);
    expect(injected.body.user.id).toBe(tieEarly._id.toString());
    expect(injected.body.chatMessages).toBe(1);
    expect(JSON.stringify(injected.body)).not.toContain("Rival Captain Secret");
    expect(JSON.stringify(injected.body)).not.toContain(tieLate._id.toString());

    const byId = await request(app)
      .get(`/api/users/${tieLate._id}/stats`)
      .set("Authorization", `Bearer ${token}`);
    expect(byId.status).toBe(404);
    const posted = await request(app)
      .post("/api/users/me/stats")
      .set("Authorization", `Bearer ${token}`)
      .send({ userId: tieLate._id.toString() });
    expect(posted.status).toBe(404);
  });

  it("breaks rank ties by earlier join date and reconciles tied totals", async () => {
    const early = await request(app)
      .get("/api/users/me/stats")
      .set("Authorization", `Bearer ${signToken(tieEarly)}`);
    const late = await request(app)
      .get("/api/users/me/stats")
      .set("Authorization", `Bearer ${signToken(tieLate)}`);
    const topRes = await request(app)
      .get("/api/users/me/stats")
      .set("Authorization", `Bearer ${signToken(top)}`);
    expect(topRes.body.rank).toBe(1);
    expect(early.body.totalPoints).toBe(50);
    expect(late.body.totalPoints).toBe(50);
    expect(early.body.rank).toBe(2);
    expect(late.body.rank).toBe(3);
    expect(early.body.predictions.pointsEarned).toBe(10);
    expect(early.body.captain.bonusPoints).toBe(40);
    expect(early.body.predictions.pointsEarned + early.body.captain.bonusPoints).toBe(50);
    expect(late.body.chatMessages).toBe(2);
  });

  it("serves only-captain, only-chat and empty fans with honest zeros", async () => {
    const captain = await request(app)
      .get("/api/users/me/stats")
      .set("Authorization", `Bearer ${signToken(captainOnly)}`);
    expect(captain.body.rank).toBe(4);
    expect(captain.body.predictions).toMatchObject({ made: 0, scored: 0, accuracy: null });
    expect(captain.body.captain).toEqual({ picks: 2, scored: 1, pending: 1, bonusPoints: 30 });
    expect(captain.body.predictions.pointsEarned + captain.body.captain.bonusPoints)
      .toBe(captain.body.totalPoints);
    expect(captain.body.chatMessages).toBe(0);

    const chat = await request(app)
      .get("/api/users/me/stats")
      .set("Authorization", `Bearer ${signToken(chatOnly)}`);
    expect(chat.body.rank).toBe(6);
    expect(chat.body.chatMessages).toBe(4);
    expect(chat.body.predictions.made).toBe(0);
    expect(chat.body.predictions.accuracy).toBeNull();
    expect(chat.body.captain).toEqual({ picks: 0, scored: 0, pending: 0, bonusPoints: 0 });

    const empty = await request(app)
      .get("/api/users/me/stats")
      .set("Authorization", `Bearer ${signToken(emptyFan)}`);
    expect(empty.body.rank).toBe(7);
    expect(empty.body.totalPoints).toBe(0);
    expect(empty.body.chatMessages).toBe(0);
    expect(empty.body.recentPredictions).toEqual([]);
    expect(empty.body.recentCaptainPicks).toEqual([]);
  });

  it("caps API recent history at twenty newest first even when a limit is requested", async () => {
    const res = await request(app)
      .get("/api/users/me/stats?limit=100")
      .set("Authorization", `Bearer ${signToken(manyFan)}`);
    expect(res.status).toBe(200);
    expect(res.body.rank).toBe(5);
    expect(res.body.predictions).toMatchObject({ made: 25, scored: 0, pending: 25, accuracy: null });
    expect(res.body.recentPredictions).toHaveLength(20);
    expect(res.body.recentPredictions.map((entry) => entry.over)).toEqual(
      Array.from({ length: 20 }, (_, i) => 25 - i)
    );
  });

  it("reports rank beyond the top fifty and restores it after bulk users leave", async () => {
    const bulk = Array.from({ length: 55 }, (_, i) => ({
      name: `Bulk Fan ${i + 1}`,
      email: `adv-bulk-${i + 1}@example.com`,
      passwordHash: "unused",
      totalPoints: 2000 - i * 10,
      createdAt: new Date(Date.UTC(2026, 1, 1, 10, i)),
      updatedAt: new Date(Date.UTC(2026, 1, 1, 10, i))
    }));
    await User.insertMany(bulk);
    try {
      const res = await request(app)
        .get("/api/users/me/stats")
        .set("Authorization", `Bearer ${signToken(emptyFan)}`);
      expect(res.status).toBe(200);
      expect(res.body.rank).toBe(62);
    } finally {
      await User.deleteMany({ email: /^adv-bulk-/ });
    }
    const restored = await request(app)
      .get("/api/users/me/stats")
      .set("Authorization", `Bearer ${signToken(emptyFan)}`);
    expect(restored.body.rank).toBe(7);
  });
});
