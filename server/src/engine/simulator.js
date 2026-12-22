import { Ball, Counter } from "../models.js";
import { applyOutcome, createInnings, oversText, randomOutcome } from "./scoring.js";
import {
  DEMO_MATCH_ID,
  ensureMatch,
  ensureRegisteredMatches,
  teamsForMatch
} from "./match-registry.js";
import { handleBallForPredictions } from "../services/predictions.js";
import {
  buildMatchResult,
  flushPendingMatchResult,
  flushPendingMatchResults,
  inningsScore
} from "../services/tournament-results.js";
import {
  flushPendingInningsSummaries,
  flushPendingInningsSummariesForMatch
} from "../services/innings-summary.js";
import { refreshPlayerStats } from "../services/player-stats.js";
import {
  flushPendingCaptainBonuses,
  scoreCaptainBonuses
} from "../services/captain.js";
import { enrichBall } from "../ai/commentary.js";
import { getLeaderElection, pausedKey } from "./leader.js";

export { ensureDemoMatch, ensureMatch, ensureRegisteredMatches } from "./match-registry.js";

let timers = [];
let running = false;
let runningMatchIds = [];
let startGeneration = 0;
const matchQueues = new Map();
const tickPending = new Set();
const pauseStates = new Map();
let publishBall = () => {};

export function setBallPublisher(fn) {
  publishBall = fn;
}

function leaderStore() {
  const election = getLeaderElection();
  return election ? election.store : null;
}

function pauseState(matchId) {
  let state = pauseStates.get(matchId);
  if (!state) {
    state = { paused: false, pendingWrite: null, errorLogged: false };
    pauseStates.set(matchId, state);
  }
  return state;
}

async function flushPauseWrite(store, matchId, state) {
  if (!store || state.pendingWrite === null) return true;
  const value = state.pendingWrite;
  try {
    if (value) await store.set(pausedKey(matchId), "1");
    else await store.del(pausedKey(matchId));
  } catch (error) {
    if (!state.errorLogged) {
      state.errorLogged = true;
      console.warn(
        `Shared pause state unavailable for ${matchId}, keeping local pause state: ${
          error && error.message ? error.message : error
        }`
      );
    }
    return false;
  }
  state.errorLogged = false;
  if (state.pendingWrite === value) state.pendingWrite = null;
  return true;
}

async function refreshPaused(store, matchId, state) {
  if (!store) return state.paused;
  if (state.pendingWrite !== null) {
    const flushed = await flushPauseWrite(store, matchId, state);
    if (!flushed) return state.paused;
  }
  try {
    const value = await store.get(pausedKey(matchId));
    state.paused = value === "1";
  } catch {
    return state.paused;
  }
  return state.paused;
}

export async function setMatchPaused(matchId, value) {
  const state = pauseState(matchId);
  state.paused = Boolean(value);
  const store = leaderStore();
  if (!store) {
    state.pendingWrite = null;
    return state.paused;
  }
  state.pendingWrite = state.paused;
  await flushPauseWrite(store, matchId, state);
  return state.paused;
}

export function isMatchPaused(matchId) {
  return pauseState(matchId).paused;
}

export async function refreshMatchPaused(matchId) {
  return refreshPaused(leaderStore(), matchId, pauseState(matchId));
}

export async function setSimulatorPaused(value) {
  return setMatchPaused(DEMO_MATCH_ID, value);
}

export function isSimulatorPaused() {
  return isMatchPaused(DEMO_MATCH_ID);
}

export async function refreshSimulatorPaused() {
  return refreshMatchPaused(DEMO_MATCH_ID);
}

async function nextSeq(matchId) {
  const counter = await Counter.findOneAndUpdate(
    { _id: `seq:${matchId}` },
    { $inc: { value: 1 } },
    { upsert: true, returnDocument: "after" }
  );
  return counter.value;
}

async function advanceAfterInnings(match, teams) {
  const finished = match.innings;
  const completedMatchNumber = finished.number === 2 ? match.matchNumber : null;
  const pendingSummary = {
    matchNumber: match.matchNumber,
    innings: finished.number,
    teamCode: teams[finished.battingTeamIndex].code,
    score: {
      runs: finished.runs,
      wickets: finished.wickets,
      legalBalls: finished.legalBalls,
      overs: oversText(finished.legalBalls)
    }
  };
  if (!Array.isArray(match.pendingSummaries)) match.pendingSummaries = [];
  const alreadyPending = match.pendingSummaries.some(
    (entry) => entry.matchNumber === pendingSummary.matchNumber && entry.innings === pendingSummary.innings
  );
  if (!alreadyPending) match.pendingSummaries.push(pendingSummary);
  if (finished.number === 1) {
    match.firstInningsScore = `${teams[finished.battingTeamIndex].code} ${finished.runs}/${finished.wickets} (${oversText(finished.legalBalls)} ov)`;
    match.firstInnings = inningsScore(teams[finished.battingTeamIndex], finished);
    match.innings = createInnings(2, 1 - finished.battingTeamIndex, finished.runs + 1);
    match.status = "innings_break";
    match.breakTicksLeft = 2;
    match.result = null;
  } else {
    const chasing = teams[finished.battingTeamIndex];
    const defending = teams[1 - finished.battingTeamIndex];
    if (finished.runs >= finished.target) {
      match.result = `${chasing.name} won by ${10 - finished.wickets} wickets`;
    } else if (finished.runs === finished.target - 1) {
      match.result = "Match tied";
    } else {
      match.result = `${defending.name} won by ${finished.target - 1 - finished.runs} runs`;
    }
    match.status = "innings_break";
    match.breakTicksLeft = 4;
    match.pendingResult = await buildMatchResult(match, teams, finished, match.result);
    match.matchNumber += 1;
    match.firstInningsScore = null;
    match.firstInnings = null;
    match.innings = createInnings(1, match.matchNumber % 2 === 0 ? 1 : 0);
  }
  await match.save();
  await flushPendingMatchResult(match);
  if (completedMatchNumber !== null) {
    try {
      await scoreCaptainBonuses(match._id, completedMatchNumber, {
        leaderboardMatchNumber: match.matchNumber
      });
    } catch (error) {
      console.warn(
        `Captain bonus scoring failed for ${match._id}:${completedMatchNumber}, will retry on a later tick: ${
          error && error.message ? error.message : error
        }`
      );
    }
  }
  void flushPendingInningsSummariesForMatch(match).catch(() => {});
  void refreshPlayerStats().catch(() => {});
}

export async function simulateOneBallForMatch(matchId, outcome = randomOutcome()) {
  const match = await ensureMatch(matchId);
  if (!match) throw new Error(`Match not found: ${matchId}`);
  if (match.pendingResult) await flushPendingMatchResult(match);
  try {
    await flushPendingCaptainBonuses(match);
  } catch (error) {
    console.warn(
      `Pending captain bonus check failed for ${match._id}, will retry on a later tick: ${
        error && error.message ? error.message : error
      }`
    );
  }
  if (match.pendingSummaries && match.pendingSummaries.length) {
    void flushPendingInningsSummariesForMatch(match).catch(() => {});
  }
  if (match.status === "innings_break") {
    if (match.breakTicksLeft > 0) {
      match.breakTicksLeft -= 1;
      await match.save();
      return null;
    }
    match.status = "live";
    await match.save();
  }
  const teams = teamsForMatch(match);
  const inningsState = match.innings.toObject ? match.innings.toObject() : match.innings;
  const { state, ball, inningsComplete } = applyOutcome(inningsState, outcome, teams);
  const seq = await nextSeq(match._id);
  const savedBall = await Ball.create({
    matchId: match._id,
    matchNumber: match.matchNumber,
    seq,
    ...ball
  });
  match.innings = state;
  match.currentSeq = seq;
  await match.save();
  if (seq % 100 === 0) {
    await Ball.deleteMany({ matchId: match._id, seq: { $lte: seq - 5000 } });
  }
  publishBall(savedBall.toObject(), match.toObject());
  enrichBall(savedBall.toObject(), match.toObject()).catch(() => {});
  await handleBallForPredictions(savedBall.toObject(), inningsComplete);
  if (inningsComplete) await advanceAfterInnings(match, teams);
  return savedBall;
}

export async function simulateOneBall(outcome = randomOutcome()) {
  return simulateOneBallForMatch(DEMO_MATCH_ID, outcome);
}

function enqueueForMatch(matchId, task) {
  const previous = matchQueues.get(matchId) || Promise.resolve();
  const tail = previous.then(task).catch((error) => {
    console.error("Simulator tick failed", error);
  });
  matchQueues.set(matchId, tail);
  return tail;
}

function queueBarrier() {
  return Promise.all([...matchQueues.values()]);
}

export function queueBallForMatch(matchId, outcome) {
  enqueueForMatch(matchId, () => simulateOneBallForMatch(matchId, outcome));
  return queueBarrier();
}

export function queueBall(outcome) {
  return queueBallForMatch(DEMO_MATCH_ID, outcome);
}

export function requestMatchTick(matchId) {
  if (!running || tickPending.has(matchId)) return queueBarrier();
  tickPending.add(matchId);
  enqueueForMatch(matchId, async () => {
    try {
      const election = getLeaderElection();
      await refreshPaused(election ? election.store : null, matchId, pauseState(matchId));
      if (election && !election.isLeader()) return null;
      if (pauseState(matchId).paused) return null;
      return await simulateOneBallForMatch(matchId);
    } finally {
      tickPending.delete(matchId);
    }
  });
  return queueBarrier();
}

export function requestSimulatorTick() {
  if (!running) return queueBarrier();
  for (const matchId of runningMatchIds) requestMatchTick(matchId);
  return queueBarrier();
}

export async function startSimulator(intervalMs) {
  if (running) return;
  const generation = startGeneration;
  const matches = await ensureRegisteredMatches();
  if (running || generation !== startGeneration) return;
  await flushPendingMatchResults();
  for (const match of matches) {
    try {
      await flushPendingCaptainBonuses(match);
    } catch {
    }
  }
  void flushPendingInningsSummaries().catch(() => {});
  if (running || generation !== startGeneration) return;
  running = true;
  runningMatchIds = matches.map((match) => match._id);
  matches.forEach((match, index) => {
    const matchId = match._id;
    const offsetMs = Math.round((intervalMs * index) / matches.length);
    const begin = () => {
      if (!running) return;
      requestMatchTick(matchId);
      timers.push(setInterval(() => requestMatchTick(matchId), intervalMs));
    };
    if (offsetMs === 0) begin();
    else timers.push(setTimeout(begin, offsetMs));
  });
}

export function stopSimulator() {
  startGeneration += 1;
  running = false;
  runningMatchIds = [];
  for (const timer of timers) clearTimeout(timer);
  timers = [];
}
