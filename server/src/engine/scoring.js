import { TEAMS } from "./teams.js";
import { hindiCommentaryFor } from "../hindi.js";

export const MAX_OVERS = 20;
export const MAX_WICKETS = 10;

export function createInnings(number = 1, battingTeamIndex = 0, target = null) {
  return {
    number,
    battingTeamIndex,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    strikerIndex: 0,
    nonStrikerIndex: 1,
    nextBatterIndex: 2,
    bowlerIndex: 10,
    thisOver: [],
    target,
    lastWicket: null
  };
}

export function oversText(legalBalls) {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

export function chipFor(outcome) {
  if (outcome.wicket) return "W";
  if (outcome.extraType === "wide") return "wd";
  if (outcome.extraType === "noball") return outcome.batRuns > 0 ? `${outcome.batRuns}nb` : "nb";
  return String(outcome.batRuns);
}

function commentaryFor(outcome, batter, bowler, state) {
  if (outcome.wicket) return `${bowler} strikes. ${batter} is out, and the batting side loses wicket number ${state.wickets}.`;
  if (outcome.extraType === "wide") return `${bowler} strays down leg. Wide called, one extra added.`;
  if (outcome.extraType === "noball") return `${bowler} oversteps. No-ball called${outcome.batRuns ? `, and ${batter} collects ${outcome.batRuns} more` : ""}.`;
  if (outcome.batRuns === 6) return `${batter} launches ${bowler} over the rope. Six runs.`;
  if (outcome.batRuns === 4) return `${batter} finds the gap off ${bowler}. Four runs.`;
  if (outcome.batRuns === 0) return `${bowler} beats ${batter}. Dot ball, pressure builds.`;
  if (outcome.batRuns === 1) return `${batter} works ${bowler} away for a single.`;
  return `${batter} places ${bowler} into the gap and comes back for ${outcome.batRuns}.`;
}

export function applyOutcome(previous, outcome, teams = TEAMS) {
  const state = structuredClone(previous);
  const battingTeam = teams[state.battingTeamIndex];
  const bowlingTeam = teams[1 - state.battingTeamIndex];
  const batter = battingTeam.players[state.strikerIndex];
  const bowler = bowlingTeam.players[state.bowlerIndex];
  const over = Math.floor(state.legalBalls / 6) + 1;
  const ballInOver = (state.legalBalls % 6) + 1;
  const legal = outcome.extraType === "none";
  const runs = outcome.batRuns + outcome.extraRuns;

  state.runs += runs;
  if (legal) state.legalBalls += 1;
  if (outcome.wicket) {
    state.wickets += 1;
    state.lastWicket = `${batter} out, ${state.runs}/${state.wickets} in ${oversText(state.legalBalls)} overs`;
  }
  state.thisOver.push(chipFor(outcome));

  const inningsComplete =
    state.wickets >= MAX_WICKETS ||
    state.legalBalls >= MAX_OVERS * 6 ||
    (state.target !== null && state.runs >= state.target);

  if (!inningsComplete) {
    if (outcome.wicket && state.nextBatterIndex <= 10) {
      state.strikerIndex = state.nextBatterIndex;
      state.nextBatterIndex += 1;
    } else if (outcome.batRuns % 2 === 1) {
      [state.strikerIndex, state.nonStrikerIndex] = [state.nonStrikerIndex, state.strikerIndex];
    }
    if (legal && state.legalBalls % 6 === 0) {
      [state.strikerIndex, state.nonStrikerIndex] = [state.nonStrikerIndex, state.strikerIndex];
      state.thisOver = [];
      state.bowlerIndex = state.bowlerIndex === 10 ? 9 : 10;
    }
  }

  return {
    state,
    inningsComplete,
    ball: {
      innings: state.number,
      over,
      ballInOver,
      legal,
      runs,
      batRuns: outcome.batRuns,
      extraType: outcome.extraType,
      extraRuns: outcome.extraRuns,
      wicket: Boolean(outcome.wicket),
      batter,
      bowler,
      commentary: commentaryFor(outcome, batter, bowler, state),
      commentarySource: "template",
      commentaryHi: hindiCommentaryFor(outcome, batter, bowler, state),
      commentaryHiSource: "template",
      scoreAfter: {
        runs: state.runs,
        wickets: state.wickets,
        legalBalls: state.legalBalls
      }
    }
  };
}

export function randomOutcome(random = Math.random) {
  const roll = random();
  if (roll < 0.30) return { batRuns: 0, extraType: "none", extraRuns: 0, wicket: false };
  if (roll < 0.62) return { batRuns: 1, extraType: "none", extraRuns: 0, wicket: false };
  if (roll < 0.72) return { batRuns: 2, extraType: "none", extraRuns: 0, wicket: false };
  if (roll < 0.75) return { batRuns: 3, extraType: "none", extraRuns: 0, wicket: false };
  if (roll < 0.86) return { batRuns: 4, extraType: "none", extraRuns: 0, wicket: false };
  if (roll < 0.92) return { batRuns: 6, extraType: "none", extraRuns: 0, wicket: false };
  if (roll < 0.965) return { batRuns: 0, extraType: "none", extraRuns: 0, wicket: true };
  if (roll < 0.985) return { batRuns: 0, extraType: "wide", extraRuns: 1, wicket: false };
  return { batRuns: random() < 0.5 ? 0 : 1, extraType: "noball", extraRuns: 1, wicket: false };
}
