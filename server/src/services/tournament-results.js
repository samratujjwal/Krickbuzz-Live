import { Ball, Match, MatchResult } from "../models.js";
import { oversText } from "../engine/scoring.js";

const failureLoggedFor = new Set();

export function inningsScore(team, innings) {
  const legalBalls = innings && innings.legalBalls !== undefined ? innings.legalBalls : null;
  return {
    teamCode: team.code,
    teamName: team.name,
    runs: innings.runs,
    wickets: innings && innings.wickets !== undefined ? innings.wickets : null,
    legalBalls,
    overs: legalBalls === null ? null : oversText(legalBalls)
  };
}

export function parseFirstInningsScore(text, teams) {
  if (typeof text !== "string") return null;
  const parsed = text.match(/^([A-Za-z]+) (\d+)\/(\d+) \((\d+)\.(\d) ov\)$/);
  if (!parsed) return null;
  const team = teams.find((candidate) => candidate.code === parsed[1]);
  if (!team) return null;
  return inningsScore(team, {
    runs: Number(parsed[2]),
    wickets: Number(parsed[3]),
    legalBalls: Number(parsed[4]) * 6 + Number(parsed[5])
  });
}

async function resolveFirstInnings(match, teams, finished) {
  const defending = teams[1 - finished.battingTeamIndex];
  const stored = match.firstInnings
    ? match.firstInnings.toObject
      ? match.firstInnings.toObject()
      : match.firstInnings
    : null;
  if (stored && stored.teamCode === defending.code && Number.isFinite(stored.runs)) {
    return inningsScore(defending, stored);
  }
  const parsed = parseFirstInningsScore(match.firstInningsScore, teams);
  if (parsed && parsed.teamCode === defending.code) return parsed;
  try {
    const lastBall = await Ball.findOne({
      matchId: match._id,
      matchNumber: match.matchNumber,
      innings: 1
    })
      .sort({ seq: -1 })
      .lean();
    if (lastBall && lastBall.scoreAfter && Number.isFinite(lastBall.scoreAfter.runs)) {
      return inningsScore(defending, lastBall.scoreAfter);
    }
  } catch {
  }
  return inningsScore(defending, {
    runs: finished.target - 1,
    wickets: null,
    legalBalls: null
  });
}

export async function buildMatchResult(match, teams, finished, resultText, completedAt = new Date()) {
  const chasing = teams[finished.battingTeamIndex];
  const defending = teams[1 - finished.battingTeamIndex];
  let winnerCode = null;
  let marginType = "tie";
  let marginValue = 0;
  if (finished.runs >= finished.target) {
    winnerCode = chasing.code;
    marginType = "wickets";
    marginValue = 10 - finished.wickets;
  } else if (finished.runs < finished.target - 1) {
    winnerCode = defending.code;
    marginType = "runs";
    marginValue = finished.target - 1 - finished.runs;
  }
  const firstInnings = await resolveFirstInnings(match, teams, finished);
  return {
    matchId: match._id,
    matchNumber: match.matchNumber,
    teamCodes: teams.map((team) => team.code),
    innings: [firstInnings, inningsScore(chasing, finished)],
    winnerCode,
    tied: winnerCode === null,
    marginType,
    marginValue,
    target: finished.target,
    resultText,
    completedAt
  };
}

function plainResult(payload) {
  const plain = payload && payload.toObject ? payload.toObject() : { ...payload };
  delete plain._id;
  delete plain.__v;
  delete plain.createdAt;
  delete plain.updatedAt;
  plain.completedAt = new Date(plain.completedAt);
  plain.innings = (plain.innings || []).map((entry) => {
    const score = entry && entry.toObject ? entry.toObject() : { ...entry };
    delete score._id;
    return score;
  });
  return plain;
}

export async function recordMatchResult(payload) {
  const doc = plainResult(payload);
  try {
    await MatchResult.updateOne(
      { matchId: doc.matchId, matchNumber: doc.matchNumber },
      { $setOnInsert: doc },
      { upsert: true }
    );
  } catch (error) {
    if (!error || error.code !== 11000) throw error;
  }
  return MatchResult.findOne({
    matchId: doc.matchId,
    matchNumber: doc.matchNumber
  }).lean();
}

export async function flushPendingMatchResult(match, logger = console) {
  if (!match || !match.pendingResult) return false;
  const payload = plainResult(match.pendingResult);
  const key = `${payload.matchId}:${payload.matchNumber}`;
  try {
    await recordMatchResult(payload);
    await Match.updateOne(
      { _id: match._id, "pendingResult.matchNumber": payload.matchNumber },
      { $set: { pendingResult: null } }
    );
    if (match.pendingResult && match.pendingResult.matchNumber === payload.matchNumber) {
      match.pendingResult = null;
    }
    failureLoggedFor.delete(key);
    return true;
  } catch (error) {
    if (!failureLoggedFor.has(key)) {
      failureLoggedFor.add(key);
      logger.warn(
        `Match result recording failed for ${key}, will retry on a later tick: ${
          error && error.message ? error.message : error
        }`
      );
    }
    return false;
  }
}

export async function flushPendingMatchResults(logger = console) {
  let matches;
  try {
    matches = await Match.find({ pendingResult: { $ne: null } });
  } catch (error) {
    logger.warn(
      `Pending match result check failed, will retry on a later tick: ${
        error && error.message ? error.message : error
      }`
    );
    return 0;
  }
  let flushed = 0;
  for (const match of matches) {
    if (await flushPendingMatchResult(match, logger)) flushed += 1;
  }
  return flushed;
}
