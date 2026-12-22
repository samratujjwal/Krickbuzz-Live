import { Ball, Prediction, User } from "../models.js";
import { getLeaderboardCache } from "./leaderboard-cache.js";

export const BUCKETS = ["0-5", "6-10", "11+"];

export function bucketForRuns(runs) {
  if (runs <= 5) return "0-5";
  if (runs <= 10) return "6-10";
  return "11+";
}

export function pointsFor(bucket, runs) {
  const actual = bucketForRuns(runs);
  if (bucket === actual) return 10;
  if (Math.abs(BUCKETS.indexOf(bucket) - BUCKETS.indexOf(actual)) === 1) return 3;
  return 0;
}

export function predictionTarget(match) {
  const legalBalls = match.innings.legalBalls;
  const over = legalBalls % 6 === 0
    ? legalBalls / 6 + 1
    : Math.floor(legalBalls / 6) + 2;
  return { matchNumber: match.matchNumber, innings: match.innings.number, over };
}

export function predictionView(prediction) {
  return {
    id: prediction._id.toString(),
    userId: prediction.userId.toString(),
    matchId: prediction.matchId,
    matchNumber: prediction.matchNumber,
    innings: prediction.innings,
    over: prediction.over,
    bucket: prediction.bucket,
    runsScored: prediction.runsScored,
    points: prediction.points,
    status: prediction.status,
    createdAt: prediction.createdAt
  };
}

async function rankedUsers() {
  const users = await User.find().sort({ totalPoints: -1, createdAt: 1 }).lean();
  return users.map((user, index) => ({
    rank: index + 1,
    userId: user._id.toString(),
    name: user.name,
    points: user.totalPoints || 0,
    movement: user.previousRank ? user.previousRank - (index + 1) : 0
  }));
}

export async function leaderboardData(userId = null) {
  try {
    const cached = await getLeaderboardCache().read(userId, 50);
    if (cached) return cached;
  } catch {
  }
  const ranked = await rankedUsers();
  const mine = userId ? ranked.find((entry) => entry.userId === userId.toString()) : null;
  return {
    leaderboard: ranked.slice(0, 50),
    me: mine ? { rank: mine.rank, points: mine.points, movement: mine.movement } : null
  };
}

async function snapshotRanks() {
  const ranked = await rankedUsers();
  if (ranked.length === 0) return;
  await User.bulkWrite(ranked.map((entry) => ({
    updateOne: {
      filter: { _id: entry.userId },
      update: { $set: { previousRank: entry.rank } }
    }
  })));
}

async function broadcast(matchId, message) {
  try {
    const { publishMessage } = await import("../realtime/hub.js");
    publishMessage(matchId, message);
  } catch (error) {
    console.error("Prediction broadcast failed", error);
  }
}

export async function lockOverPredictions(matchId, matchNumber, innings, over) {
  await Prediction.updateMany(
    { matchId, matchNumber, innings, over, status: "open" },
    { $set: { status: "locked" } }
  );
}

export async function scoreOver(matchId, matchNumber, innings, over) {
  const pending = await Prediction.find({
    matchId, matchNumber, innings, over, status: { $ne: "scored" }
  });
  if (pending.length === 0) return null;
  const balls = await Ball.find({ matchId, matchNumber, innings, over });
  const runs = balls.reduce((sum, ball) => sum + ball.runs, 0);
  await snapshotRanks();
  let scored = 0;
  for (const prediction of pending) {
    const points = pointsFor(prediction.bucket, runs);
    const transition = await Prediction.findOneAndUpdate(
      { _id: prediction._id, status: { $ne: "scored" } },
      { $set: { status: "scored", runsScored: runs, points } },
      { returnDocument: "after" }
    );
    if (transition) {
      scored += 1;
      if (points > 0) {
        const user = await User.findOneAndUpdate(
          { _id: prediction.userId },
          { $inc: { totalPoints: points } },
          { returnDocument: "after" }
        ).lean();
        if (user) await getLeaderboardCache().update(user);
      }
    }
  }
  if (scored === 0) return null;
  const { leaderboard } = await leaderboardData();
  await broadcast(matchId, {
    type: "prediction_scored",
    matchId,
    matchNumber,
    innings,
    over,
    runs,
    bucket: bucketForRuns(runs)
  });
  await broadcast(matchId, { type: "leaderboard", matchId, leaderboard });
  return { runs, bucket: bucketForRuns(runs), scored };
}

export async function voidUnstartedPredictions(matchId, matchNumber, innings, afterOver) {
  const pending = await Prediction.find({
    matchId, matchNumber, innings, over: { $gt: afterOver }, status: { $ne: "scored" }
  });
  if (pending.length === 0) return 0;
  await snapshotRanks();
  let voided = 0;
  for (const prediction of pending) {
    const transition = await Prediction.findOneAndUpdate(
      { _id: prediction._id, status: { $ne: "scored" } },
      { $set: { status: "scored", runsScored: null, points: 0 } },
      { returnDocument: "after" }
    );
    if (transition) {
      voided += 1;
      await broadcast(matchId, {
        type: "prediction_scored",
        matchId,
        matchNumber,
        innings,
        over: prediction.over,
        runs: null,
        bucket: null,
        voided: true
      });
    }
  }
  if (voided > 0) {
    const { leaderboard } = await leaderboardData();
    await broadcast(matchId, { type: "leaderboard", matchId, leaderboard });
  }
  return voided;
}

export async function handleBallForPredictions(ball, inningsComplete) {
  if (ball.ballInOver === 1) {
    await lockOverPredictions(ball.matchId, ball.matchNumber, ball.innings, ball.over);
  }
  const overComplete = ball.legal && ball.scoreAfter.legalBalls % 6 === 0;
  if (overComplete || inningsComplete) {
    await scoreOver(ball.matchId, ball.matchNumber, ball.innings, ball.over);
  }
  if (inningsComplete) {
    await voidUnstartedPredictions(ball.matchId, ball.matchNumber, ball.innings, ball.over);
  }
}
