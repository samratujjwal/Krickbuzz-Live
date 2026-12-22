import { Ball, CaptainPick, User } from "../models.js";
import { teamsForMatch } from "../engine/match-registry.js";
import { getLeaderboardCache } from "./leaderboard-cache.js";
import {
  broadcastMatchMessage,
  leaderboardData,
  snapshotRanks
} from "./predictions.js";

export const CAPTAIN_LOCK_INNINGS = 1;
export const CAPTAIN_LOCK_OVER = 5;
export const CAPTAIN_WICKET_POINTS = 20;

const dayKeyFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit"
});

export function istDayKey(date = new Date()) {
  return dayKeyFormatter.format(date);
}

export function captainCurrentOver(match) {
  const legalBalls = match && match.innings ? Number(match.innings.legalBalls) || 0 : 0;
  return Math.floor(legalBalls / 6) + 1;
}

export function captainLockState(match) {
  const innings = match && match.innings ? match.innings.number : 1;
  const over = captainCurrentOver(match);
  const locked =
    !match ||
    match.status === "completed" ||
    innings !== CAPTAIN_LOCK_INNINGS ||
    over >= CAPTAIN_LOCK_OVER;
  return {
    locked,
    innings,
    over,
    lockInnings: CAPTAIN_LOCK_INNINGS,
    lockOver: CAPTAIN_LOCK_OVER
  };
}

export function matchSquads(match) {
  return teamsForMatch(match).map((team) => ({
    code: team.code,
    name: team.name,
    players: [...team.players]
  }));
}

function normalizePlayerName(value) {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
}

export function findSquadPlayer(match, player) {
  const wanted = normalizePlayerName(player).toLowerCase();
  if (!wanted) return null;
  for (const team of teamsForMatch(match)) {
    const name = team.players.find((candidate) => candidate.toLowerCase() === wanted);
    if (name) return { player: name, teamCode: team.code, teamName: team.name };
  }
  return null;
}

export function captainView(pick) {
  if (!pick) return null;
  return {
    id: pick._id.toString(),
    userId: pick.userId.toString(),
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
    createdAt: pick.createdAt,
    updatedAt: pick.updatedAt
  };
}

export function captainSummary(pick) {
  if (!pick) return null;
  return {
    player: pick.player,
    teamCode: pick.teamCode,
    status: pick.status,
    captainRuns: pick.captainRuns ?? null,
    captainWickets: pick.captainWickets ?? null,
    bonusPoints: pick.bonusPoints ?? null
  };
}

export async function currentCaptain(userId, match) {
  if (!userId || !match) return null;
  return CaptainPick.findOne({
    userId,
    matchId: match._id,
    matchNumber: match.matchNumber
  });
}

export async function captainStateFor(userId, match, now = new Date()) {
  const pick = userId ? await currentCaptain(userId, match) : null;
  const lock = captainLockState(match);
  return {
    matchId: match._id,
    matchNumber: match.matchNumber,
    dayKey: istDayKey(now),
    locked: lock.locked || Boolean(pick && pick.status === "scored"),
    lock: { innings: lock.lockInnings, over: lock.lockOver },
    current: { innings: lock.innings, over: lock.over },
    squads: matchSquads(match),
    captain: captainView(pick)
  };
}

export async function saveCaptainPick({ userId, match, squadPlayer, now = new Date() }) {
  const filter = { userId, matchId: match._id, matchNumber: match.matchNumber };
  const fields = {
    dayKey: istDayKey(now),
    player: squadPlayer.player,
    teamCode: squadPlayer.teamCode
  };
  try {
    const pick = await CaptainPick.create({
      ...filter,
      ...fields,
      status: "open",
      captainRuns: null,
      captainWickets: null,
      bonusPoints: null,
      scoredAt: null
    });
    return { pick, created: true, alreadyScored: false };
  } catch (error) {
    if (!error || error.code !== 11000) throw error;
    const pick = await CaptainPick.findOneAndUpdate(
      { ...filter, status: "open" },
      { $set: fields },
      { returnDocument: "after" }
    );
    if (!pick) {
      const scored = await CaptainPick.findOne(filter);
      return { pick: scored, created: false, alreadyScored: true };
    }
    return { pick, created: false, alreadyScored: false };
  }
}

export function captainBonusForBalls(balls, player) {
  let captainRuns = 0;
  let captainWickets = 0;
  for (const ball of balls || []) {
    if (ball.batter === player) captainRuns += Number(ball.batRuns) || 0;
    if (ball.bowler === player && ball.wicket) captainWickets += 1;
  }
  return {
    captainRuns,
    captainWickets,
    bonusPoints: captainRuns + CAPTAIN_WICKET_POINTS * captainWickets
  };
}

export async function scoreCaptainBonuses(matchId, matchNumber, options = {}) {
  const pending = await CaptainPick.find({ matchId, matchNumber, status: "open" });
  if (pending.length === 0) {
    return { matchId, matchNumber, scored: 0, awardedPoints: 0, awards: [] };
  }
  const balls = await Ball.find({ matchId, matchNumber }).lean();
  const planned = pending.map((pick) => ({
    pick,
    ...captainBonusForBalls(balls, pick.player)
  }));
  if (planned.some((entry) => entry.bonusPoints > 0)) {
    await snapshotRanks();
  }
  const awards = [];
  let awardedPoints = 0;
  for (const entry of planned) {
    const transition = await CaptainPick.findOneAndUpdate(
      { _id: entry.pick._id, status: "open" },
      {
        $set: {
          status: "scored",
          captainRuns: entry.captainRuns,
          captainWickets: entry.captainWickets,
          bonusPoints: entry.bonusPoints,
          scoredAt: new Date()
        }
      },
      { returnDocument: "after" }
    );
    if (!transition) continue;
    awards.push({
      userId: transition.userId.toString(),
      player: transition.player,
      teamCode: transition.teamCode,
      captainRuns: entry.captainRuns,
      captainWickets: entry.captainWickets,
      bonusPoints: entry.bonusPoints
    });
    if (entry.bonusPoints > 0) {
      awardedPoints += entry.bonusPoints;
      const user = await User.findOneAndUpdate(
        { _id: transition.userId },
        { $inc: { totalPoints: entry.bonusPoints } },
        { returnDocument: "after" }
      ).lean();
      if (user) await getLeaderboardCache().update(user);
    }
  }
  if (awards.length === 0) {
    return { matchId, matchNumber, scored: 0, awardedPoints: 0, awards: [] };
  }
  await broadcastMatchMessage(matchId, {
    type: "captain_bonus",
    matchId,
    matchNumber,
    awards
  });
  if (awardedPoints > 0) {
    const leaderboardMatchNumber = options.leaderboardMatchNumber || matchNumber;
    const { leaderboard } = await leaderboardData(null, {
      matchId,
      matchNumber: leaderboardMatchNumber
    });
    await broadcastMatchMessage(matchId, { type: "leaderboard", matchId, leaderboard });
  }
  return { matchId, matchNumber, scored: awards.length, awardedPoints, awards };
}

export async function flushPendingCaptainBonuses(match) {
  if (!match) return 0;
  const matchNumbers = await CaptainPick.distinct("matchNumber", {
    matchId: match._id,
    status: "open",
    $or: [
      { matchNumber: { $lt: match.matchNumber } },
      ...(match.status === "completed" ? [{ matchNumber: match.matchNumber }] : [])
    ]
  });
  let scored = 0;
  for (const matchNumber of matchNumbers.sort((a, b) => a - b)) {
    const result = await scoreCaptainBonuses(match._id, matchNumber, {
      leaderboardMatchNumber: match.matchNumber
    });
    scored += result.scored;
  }
  return scored;
}
