import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../server/src/app.js";
import { connectDb, disconnectDb } from "../server/src/db.js";
import { signToken } from "../server/src/middleware/auth.js";
import { CaptainPick, ChatMessage, Prediction, User } from "../server/src/models.js";
import {
  aggregateUserStats,
  predictionResult
} from "../server/src/services/user-stats.js";

const app = createApp();

function prediction(index, bucket, runsScored, points, status = "scored") {
  return {
    _id: `prediction-${String(index).padStart(2, "0")}`,
    matchId: "demo",
    matchNumber: 1,
    innings: 1,
    over: index,
    bucket,
    runsScored,
    points,
    status,
    createdAt: new Date(Date.UTC(2026, 11, 20, 10, index))
  };
}

function captainPick(index, status, bonusPoints) {
  return {
    _id: `captain-${index}`,
    matchId: "demo",
    matchNumber: index,
    dayKey: "2026-12-20",
    player: `Player ${index}`,
    teamCode: "MUM",
    status,
    captainRuns: status === "scored" ? bonusPoints : null,
    captainWickets: status === "scored" ? 0 : null,
    bonusPoints,
    scoredAt: status === "scored" ? new Date(Date.UTC(2026, 11, 20, 12, index)) : null,
    createdAt: new Date(Date.UTC(2026, 11, 20, 9, index))
  };
}

const heroUser = {
  _id: "user-hero",
  name: "Hero Fan",
  totalPoints: 81,
  createdAt: new Date(Date.UTC(2026, 11, 1, 10, 0))
};

function seededPredictions() {
  return [
    prediction(1, "0-5", 4, 10),
    prediction(2, "0-5", 8, 3),
    prediction(3, "0-5", 14, 0),
    prediction(4, "11+", 12, 10),
    prediction(5, "6-10", 6, 10),
    prediction(6, "11+", 10, 3),
    prediction(7, "6-10", null, 0),
    prediction(8, "0-5", null, 0, "open"),
    prediction(9, "11+", null, 0, "locked"),
    prediction(10, "11+", 2, 0)
  ];
}

describe("user stats aggregation", () => {
  it("classifies exact, adjacent, miss, voided and pending at bucket edges", () => {
    expect(predictionResult(prediction(1, "0-5", 5, 10))).toBe("exact");
    expect(predictionResult(prediction(2, "0-5", 6, 3))).toBe("adjacent");
    expect(predictionResult(prediction(3, "0-5", 11, 0))).toBe("miss");
    expect(predictionResult(prediction(4, "11+", 10, 3))).toBe("adjacent");
    expect(predictionResult(prediction(5, "6-10", null, 0))).toBe("voided");
    expect(predictionResult(prediction(6, "6-10", null, 0, "open"))).toBe("pending");
    expect(predictionResult(prediction(7, "6-10", null, 0, "locked"))).toBe("pending");
  });

  it("hand-checks accuracy, streaks, captain bonus and recent history", () => {
    const stats = aggregateUserStats({
      user: heroUser,
      predictions: [...seededPredictions()].reverse(),
      captainPicks: [
        captainPick(1, "scored", 45),
        captainPick(2, "scored", 0),
        captainPick(3, "open", null)
      ],
      chatMessages: 7,
      rank: 2
    });
    expect(stats.user).toEqual({
      id: "user-hero",
      name: "Hero Fan",
      joinedAt: heroUser.createdAt
    });
    expect(stats.totalPoints).toBe(81);
    expect(stats.rank).toBe(2);
    expect(stats.predictions).toEqual({
      made: 10,
      scored: 7,
      pending: 2,
      voided: 1,
      exact: 3,
      adjacent: 2,
      miss: 2,
      accuracy: 42.9,
      scoringRate: 71.4,
      currentStreak: 0,
      bestStreak: 3,
      pointsEarned: 36
    });
    expect(stats.captain).toEqual({ picks: 3, scored: 2, pending: 1, bonusPoints: 45 });
    expect(stats.chatMessages).toBe(7);
    expect(stats.predictions.pointsEarned + stats.captain.bonusPoints).toBe(stats.totalPoints);
    expect(stats.recentPredictions).toHaveLength(10);
    expect(stats.recentPredictions[0]).toMatchObject({
      id: "prediction-10",
      bucket: "11+",
      actualBucket: "0-5",
      runsScored: 2,
      points: 0,
      result: "miss"
    });
    expect(stats.recentPredictions[2]).toMatchObject({
      id: "prediction-08",
      actualBucket: null,
      runsScored: null,
      result: "pending"
    });
    expect(stats.recentPredictions[3]).toMatchObject({
      id: "prediction-07",
      actualBucket: null,
      result: "voided"
    });
    expect(stats.recentCaptainPicks.map((pick) => pick.id)).toEqual([
      "captain-3",
      "captain-2",
      "captain-1"
    ]);
    expect(stats.recentCaptainPicks[0]).toMatchObject({
      status: "open",
      bonusPoints: null,
      captainRuns: null
    });
  });

  it("counts current streak back from the latest scored prediction only", () => {
    const stats = aggregateUserStats({
      user: heroUser,
      predictions: [
        prediction(1, "0-5", 4, 10),
        prediction(2, "0-5", 4, 10),
        prediction(3, "0-5", 8, 3),
        prediction(4, "0-5", 14, 0),
        prediction(5, "6-10", null, 0),
        prediction(6, "11+", 15, 10),
        prediction(7, "0-5", null, 0, "open")
      ],
      captainPicks: [],
      chatMessages: 0,
      rank: null
    });
    expect(stats.predictions).toMatchObject({
      made: 7,
      scored: 5,
      pending: 1,
      voided: 1,
      exact: 3,
      adjacent: 1,
      miss: 1,
      accuracy: 60,
      scoringRate: 80,
      currentStreak: 1,
      bestStreak: 3,
      pointsEarned: 33
    });
    expect(stats.rank).toBeNull();
  });

  it("returns honest zeros and null rates for an empty history", () => {
    const stats = aggregateUserStats({
      user: { _id: "user-new", name: "New Fan", totalPoints: 0, createdAt: heroUser.createdAt },
      predictions: [],
      captainPicks: [],
      chatMessages: 0,
      rank: 4
    });
    expect(stats.totalPoints).toBe(0);
    expect(stats.rank).toBe(4);
    expect(stats.predictions).toEqual({
      made: 0,
      scored: 0,
      pending: 0,
      voided: 0,
      exact: 0,
      adjacent: 0,
      miss: 0,
      accuracy: null,
      scoringRate: null,
      currentStreak: 0,
      bestStreak: 0,
      pointsEarned: 0
    });
    expect(stats.captain).toEqual({ picks: 0, scored: 0, pending: 0, bonusPoints: 0 });
    expect(stats.chatMessages).toBe(0);
    expect(stats.recentPredictions).toEqual([]);
    expect(stats.recentCaptainPicks).toEqual([]);
  });

  it("keeps pending-only accuracy null and caps recent history at twenty", () => {
    const pendingOnly = aggregateUserStats({
      user: heroUser,
      predictions: [prediction(1, "0-5", null, 0, "open")],
      captainPicks: [],
      chatMessages: 0,
      rank: 1
    });
    expect(pendingOnly.predictions.accuracy).toBeNull();
    expect(pendingOnly.predictions.scoringRate).toBeNull();
    expect(pendingOnly.predictions.currentStreak).toBe(0);

    const many = Array.from({ length: 25 }, (_, index) =>
      prediction(index + 1, "0-5", 4, 10)
    );
    const stats = aggregateUserStats({
      user: heroUser,
      predictions: many,
      captainPicks: [],
      chatMessages: 0,
      rank: 1
    });
    expect(stats.predictions.made).toBe(25);
    expect(stats.predictions.currentStreak).toBe(25);
    expect(stats.recentPredictions).toHaveLength(20);
    expect(stats.recentPredictions[0].id).toBe("prediction-25");
    expect(stats.recentPredictions[19].id).toBe("prediction-06");
  });
});

describe("GET /api/users/me/stats", () => {
  let hero;
  let rival;
  let emptyFan;

  beforeAll(async () => {
    await connectDb(process.env.TEST_MONGODB_URI || "");
    await Promise.all([
      User.deleteMany({}),
      Prediction.deleteMany({}),
      CaptainPick.deleteMany({}),
      ChatMessage.deleteMany({})
    ]);
    rival = await User.create({
      name: "Rival Fan",
      email: "rival-stats@example.com",
      passwordHash: "unused",
      totalPoints: 100
    });
    hero = await User.create({
      name: "Hero Fan",
      email: "hero-stats@example.com",
      passwordHash: "unused",
      totalPoints: 81
    });
    emptyFan = await User.create({
      name: "Empty Fan",
      email: "empty-stats@example.com",
      passwordHash: "unused",
      totalPoints: 0
    });
    await Prediction.insertMany(
      seededPredictions().map((entry) => ({
        userId: hero._id,
        matchId: entry.matchId,
        matchNumber: entry.matchNumber,
        innings: entry.innings,
        over: entry.over,
        bucket: entry.bucket,
        runsScored: entry.runsScored,
        points: entry.points,
        status: entry.status,
        createdAt: entry.createdAt,
        updatedAt: entry.createdAt
      }))
    );
    await Prediction.create({
      userId: rival._id,
      matchId: "demo",
      matchNumber: 1,
      innings: 1,
      over: 1,
      bucket: "11+",
      runsScored: 15,
      points: 10,
      status: "scored"
    });
    await CaptainPick.insertMany([
      {
        userId: hero._id,
        matchId: "demo",
        matchNumber: 1,
        dayKey: "2026-12-20",
        player: "Aarav Shah",
        teamCode: "MUM",
        status: "scored",
        captainRuns: 45,
        captainWickets: 0,
        bonusPoints: 45,
        scoredAt: new Date()
      },
      {
        userId: hero._id,
        matchId: "demo",
        matchNumber: 2,
        dayKey: "2026-12-20",
        player: "Kabir Singh",
        teamCode: "DEL",
        status: "scored",
        captainRuns: 0,
        captainWickets: 0,
        bonusPoints: 0,
        scoredAt: new Date()
      },
      {
        userId: hero._id,
        matchId: "demo",
        matchNumber: 3,
        dayKey: "2026-12-20",
        player: "Rohan Verma",
        teamCode: "MUM",
        status: "open"
      },
      {
        userId: rival._id,
        matchId: "demo",
        matchNumber: 1,
        dayKey: "2026-12-20",
        player: "Arjun Malhotra",
        teamCode: "DEL",
        status: "scored",
        captainRuns: 90,
        captainWickets: 0,
        bonusPoints: 90,
        scoredAt: new Date()
      }
    ]);
    await ChatMessage.insertMany([
      { matchId: "demo", userId: hero._id, name: "Hero Fan", text: "One" },
      { matchId: "demo", userId: hero._id, name: "Hero Fan", text: "Two" },
      { matchId: "demo", userId: rival._id, name: "Rival Fan", text: "Rival one" },
      { matchId: "demo", userId: rival._id, name: "Rival Fan", text: "Rival two" },
      { matchId: "demo", userId: rival._id, name: "Rival Fan", text: "Rival three" }
    ]);
  }, 180000);

  afterAll(async () => {
    await disconnectDb();
  }, 60000);

  it("rejects guests and invalid tokens with 401", async () => {
    const guest = await request(app).get("/api/users/me/stats");
    expect(guest.status).toBe(401);
    expect(guest.body.error.code).toBe("UNAUTHORIZED");

    const invalid = await request(app)
      .get("/api/users/me/stats")
      .set("Authorization", "Bearer not-a-token");
    expect(invalid.status).toBe(401);
  });

  it("returns only the signed-in fan stats with leaderboard rank", async () => {
    const res = await request(app)
      .get("/api/users/me/stats")
      .set("Authorization", `Bearer ${signToken(hero)}`);
    expect(res.status).toBe(200);
    expect(res.body.user.id).toBe(hero._id.toString());
    expect(res.body.user.name).toBe("Hero Fan");
    expect(res.body.user.joinedAt).toBeTruthy();
    expect(res.body.totalPoints).toBe(81);
    expect(res.body.rank).toBe(2);
    expect(res.body.predictions).toMatchObject({
      made: 10,
      scored: 7,
      pending: 2,
      voided: 1,
      exact: 3,
      adjacent: 2,
      miss: 2,
      accuracy: 42.9,
      scoringRate: 71.4,
      currentStreak: 0,
      bestStreak: 3,
      pointsEarned: 36
    });
    expect(res.body.captain).toEqual({ picks: 3, scored: 2, pending: 1, bonusPoints: 45 });
    expect(res.body.chatMessages).toBe(2);
    expect(res.body.recentPredictions).toHaveLength(10);
    expect(res.body.recentCaptainPicks).toHaveLength(3);
    expect(JSON.stringify(res.body)).not.toContain("Rival Fan");
    expect(JSON.stringify(res.body)).not.toContain("Arjun Malhotra");
    expect(JSON.stringify(res.body)).not.toContain(rival._id.toString());
  });

  it("returns honest zeros for a fan with no history", async () => {
    const res = await request(app)
      .get("/api/users/me/stats")
      .set("Authorization", `Bearer ${signToken(emptyFan)}`);
    expect(res.status).toBe(200);
    expect(res.body.totalPoints).toBe(0);
    expect(res.body.rank).toBe(3);
    expect(res.body.predictions.made).toBe(0);
    expect(res.body.predictions.accuracy).toBeNull();
    expect(res.body.captain).toEqual({ picks: 0, scored: 0, pending: 0, bonusPoints: 0 });
    expect(res.body.chatMessages).toBe(0);
    expect(res.body.recentPredictions).toEqual([]);
    expect(res.body.recentCaptainPicks).toEqual([]);
  });
});
