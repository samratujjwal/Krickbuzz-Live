import { CaptainPick, ChatMessage, Prediction } from "../models.js";
import { BUCKETS, bucketForRuns, leaderboardData } from "./predictions.js";

export const RECENT_HISTORY_LIMIT = 20;

function round1(value) {
  return value === null ? null : Number(value.toFixed(1));
}

function finiteNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function timeValue(value) {
  const time = value ? new Date(value).getTime() : 0;
  return Number.isFinite(time) ? time : 0;
}

function chronological(items) {
  return [...items].sort((a, b) => {
    const byTime = timeValue(a.createdAt) - timeValue(b.createdAt);
    if (byTime !== 0) return byTime;
    return String(a._id || a.id || "").localeCompare(String(b._id || b.id || ""));
  });
}

export function predictionResult(prediction) {
  if (!prediction || prediction.status !== "scored") return "pending";
  if (prediction.runsScored === null || prediction.runsScored === undefined) return "voided";
  const actual = bucketForRuns(prediction.runsScored);
  if (prediction.bucket === actual) return "exact";
  const bucketIndex = BUCKETS.indexOf(prediction.bucket);
  const actualIndex = BUCKETS.indexOf(actual);
  if (bucketIndex === -1 || actualIndex === -1) return "miss";
  if (Math.abs(bucketIndex - actualIndex) === 1) {
    return "adjacent";
  }
  return "miss";
}

function predictionHistoryView(prediction) {
  const runsScored =
    prediction.runsScored === null || prediction.runsScored === undefined
      ? null
      : prediction.runsScored;
  return {
    id: String(prediction._id || prediction.id),
    matchId: prediction.matchId,
    matchNumber: prediction.matchNumber,
    innings: prediction.innings,
    over: prediction.over,
    bucket: prediction.bucket,
    actualBucket: runsScored === null ? null : bucketForRuns(runsScored),
    runsScored,
    points: prediction.points || 0,
    status: prediction.status,
    result: predictionResult(prediction),
    createdAt: prediction.createdAt || null
  };
}

function captainHistoryView(pick) {
  return {
    id: String(pick._id || pick.id),
    matchId: pick.matchId,
    matchNumber: pick.matchNumber,
    dayKey: pick.dayKey,
    player: pick.player,
    teamCode: pick.teamCode,
    status: pick.status,
    captainRuns: pick.captainRuns ?? null,
    captainWickets: pick.captainWickets ?? null,
    bonusPoints: pick.bonusPoints ?? null,
    scoredAt: pick.scoredAt || null,
    createdAt: pick.createdAt || null
  };
}

export function aggregateUserStats({
  user,
  predictions = [],
  captainPicks = [],
  chatMessages = 0,
  rank = null,
  recentLimit = RECENT_HISTORY_LIMIT
}) {
  const orderedPredictions = chronological(predictions);
  const orderedCaptainPicks = chronological(captainPicks);
  const limit = Math.max(0, Math.trunc(recentLimit) || 0);

  let scored = 0;
  let pending = 0;
  let voided = 0;
  let exact = 0;
  let adjacent = 0;
  let miss = 0;
  let predictionPoints = 0;
  let currentStreak = 0;
  let bestStreak = 0;
  let runningStreak = 0;

  for (const prediction of orderedPredictions) {
    const result = predictionResult(prediction);
    if (result === "pending") {
      pending += 1;
      continue;
    }
    if (result === "voided") {
      voided += 1;
      continue;
    }
    scored += 1;
    if (result === "exact") exact += 1;
    if (result === "adjacent") adjacent += 1;
    if (result === "miss") miss += 1;
    const points = finiteNumber(prediction.points);
    predictionPoints += points;
    if (points > 0) {
      runningStreak += 1;
      if (runningStreak > bestStreak) bestStreak = runningStreak;
    } else {
      runningStreak = 0;
    }
  }
  currentStreak = runningStreak;

  let captainScored = 0;
  let captainPending = 0;
  let captainBonusPoints = 0;
  for (const pick of orderedCaptainPicks) {
    if (pick.status === "scored") {
      captainScored += 1;
      captainBonusPoints += finiteNumber(pick.bonusPoints);
    } else {
      captainPending += 1;
    }
  }

  return {
    user: {
      id: String(user._id || user.id),
      name: user.name,
      joinedAt: user.createdAt || null
    },
    totalPoints: user.totalPoints || 0,
    rank: rank === undefined ? null : rank,
    predictions: {
      made: orderedPredictions.length,
      scored,
      pending,
      voided,
      exact,
      adjacent,
      miss,
      accuracy: scored === 0 ? null : round1((exact / scored) * 100),
      scoringRate: scored === 0 ? null : round1(((exact + adjacent) / scored) * 100),
      currentStreak,
      bestStreak,
      pointsEarned: predictionPoints
    },
    captain: {
      picks: orderedCaptainPicks.length,
      scored: captainScored,
      pending: captainPending,
      bonusPoints: captainBonusPoints
    },
    chatMessages: chatMessages || 0,
    recentPredictions: (limit === 0 ? [] : orderedPredictions.slice(-limit))
      .reverse()
      .map(predictionHistoryView),
    recentCaptainPicks: (limit === 0 ? [] : orderedCaptainPicks.slice(-limit))
      .reverse()
      .map(captainHistoryView)
  };
}

export async function userStatsFor(user) {
  const [predictions, captainPicks, chatMessages, board] = await Promise.all([
    Prediction.find({ userId: user._id }).sort({ createdAt: 1, _id: 1 }).lean(),
    CaptainPick.find({ userId: user._id }).sort({ createdAt: 1, _id: 1 }).lean(),
    ChatMessage.countDocuments({ userId: user._id }),
    leaderboardData(user._id)
  ]);
  return aggregateUserStats({
    user,
    predictions,
    captainPicks,
    chatMessages,
    rank: board && board.me ? board.me.rank : null
  });
}
