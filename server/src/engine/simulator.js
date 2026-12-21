import { Ball, Counter, Match } from "../models.js";
import { TEAMS } from "./teams.js";
import { applyOutcome, createInnings, oversText, randomOutcome } from "./scoring.js";
import { handleBallForPredictions } from "../services/predictions.js";
import { enrichBall } from "../ai/commentary.js";

let timer = null;
let queue = Promise.resolve();
let publishBall = () => {};
let paused = false;

export function setBallPublisher(fn) {
  publishBall = fn;
}

export function setSimulatorPaused(value) {
  paused = Boolean(value);
  return paused;
}

export function isSimulatorPaused() {
  return paused;
}

export async function ensureDemoMatch() {
  let match = await Match.findById("demo");
  if (!match) {
    match = await Match.create({ _id: "demo", innings: createInnings(1, 0) });
  }
  return match;
}

async function nextSeq(matchId) {
  const counter = await Counter.findOneAndUpdate(
    { _id: `seq:${matchId}` },
    { $inc: { value: 1 } },
    { upsert: true, returnDocument: "after" }
  );
  return counter.value;
}

async function advanceAfterInnings(match) {
  const finished = match.innings;
  if (finished.number === 1) {
    match.firstInningsScore = `${TEAMS[finished.battingTeamIndex].code} ${finished.runs}/${finished.wickets} (${oversText(finished.legalBalls)} ov)`;
    match.innings = createInnings(2, 1 - finished.battingTeamIndex, finished.runs + 1);
    match.status = "innings_break";
    match.breakTicksLeft = 2;
    match.result = null;
  } else {
    const chasing = TEAMS[finished.battingTeamIndex];
    const defending = TEAMS[1 - finished.battingTeamIndex];
    if (finished.runs >= finished.target) {
      match.result = `${chasing.name} won by ${10 - finished.wickets} wickets`;
    } else if (finished.runs === finished.target - 1) {
      match.result = "Match tied";
    } else {
      match.result = `${defending.name} won by ${finished.target - 1 - finished.runs} runs`;
    }
    match.status = "innings_break";
    match.breakTicksLeft = 4;
    match.matchNumber += 1;
    match.firstInningsScore = null;
    match.innings = createInnings(1, match.matchNumber % 2 === 0 ? 1 : 0);
  }
  await match.save();
}

export async function simulateOneBall(outcome = randomOutcome()) {
  const match = await ensureDemoMatch();
  if (match.status === "innings_break") {
    if (match.breakTicksLeft > 0) {
      match.breakTicksLeft -= 1;
      await match.save();
      return null;
    }
    match.status = "live";
    await match.save();
  }
  const inningsState = match.innings.toObject ? match.innings.toObject() : match.innings;
  const { state, ball, inningsComplete } = applyOutcome(inningsState, outcome);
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
  if (inningsComplete) await advanceAfterInnings(match);
  return savedBall;
}

export function queueBall(outcome) {
  queue = queue.then(() => simulateOneBall(outcome)).catch((error) => {
    console.error("Simulator tick failed", error);
  });
  return queue;
}

function queueTick() {
  queue = queue
    .then(() => (paused ? null : simulateOneBall()))
    .catch((error) => {
      console.error("Simulator tick failed", error);
    });
  return queue;
}

export async function startSimulator(intervalMs) {
  await ensureDemoMatch();
  if (timer) return;
  timer = setInterval(queueTick, intervalMs);
  queueTick();
}

export function stopSimulator() {
  if (timer) clearInterval(timer);
  timer = null;
}
