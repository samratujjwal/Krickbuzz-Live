import { teamsForMatch } from "./engine/match-registry.js";
import { oversText } from "./engine/scoring.js";

export function matchView(match) {
  const innings = match.innings;
  const teams = teamsForMatch(match);
  const batting = teams[innings.battingTeamIndex];
  const bowling = teams[1 - innings.battingTeamIndex];
  const overs = innings.legalBalls / 6;
  const crr = overs > 0 ? Number((innings.runs / overs).toFixed(2)) : 0;
  const ballsLeft = 120 - innings.legalBalls;
  const projected = innings.number === 1 && ballsLeft > 0
    ? Math.round(innings.runs + crr * (ballsLeft / 6))
    : null;
  return {
    id: match._id,
    matchNumber: match.matchNumber,
    status: match.status,
    result: match.result,
    teams: teams.map((team) => ({ code: team.code, name: team.name })),
    battingTeam: batting.code,
    bowlingTeam: bowling.code,
    innings: innings.number,
    score: {
      runs: innings.runs,
      wickets: innings.wickets,
      legalBalls: innings.legalBalls,
      overs: oversText(innings.legalBalls),
      crr,
      projected,
      target: innings.target,
      runsNeeded: innings.target ? Math.max(innings.target - innings.runs, 0) : null,
      ballsLeft
    },
    striker: batting.players[innings.strikerIndex],
    nonStriker: batting.players[innings.nonStrikerIndex],
    bowler: bowling.players[innings.bowlerIndex],
    thisOver: innings.thisOver,
    lastWicket: innings.lastWicket,
    firstInningsScore: match.firstInningsScore,
    currentSeq: match.currentSeq,
    updatedAt: match.updatedAt
  };
}

export function summaryView(summary) {
  if (!summary) return null;
  return {
    id: summary._id.toString(),
    matchId: summary.matchId,
    matchNumber: summary.matchNumber,
    innings: summary.innings,
    teamCode: summary.teamCode,
    score: {
      runs: summary.score.runs,
      wickets: summary.score.wickets,
      legalBalls: summary.score.legalBalls,
      overs: summary.score.overs
    },
    highlights: (summary.highlights || []).map((highlight) => ({
      kind: highlight.kind,
      text: highlight.text
    })),
    highlightsHi: (summary.highlightsHi || []).map((highlight) => ({
      kind: highlight.kind,
      text: highlight.text
    })),
    topScorer: summary.topScorer
      ? {
          name: summary.topScorer.name,
          runs: summary.topScorer.runs,
          balls: summary.topScorer.balls,
          fours: summary.topScorer.fours,
          sixes: summary.topScorer.sixes
        }
      : null,
    bestBowler: summary.bestBowler
      ? {
          name: summary.bestBowler.name,
          wickets: summary.bestBowler.wickets,
          runsConceded: summary.bestBowler.runsConceded,
          legalBalls: summary.bestBowler.legalBalls,
          overs: summary.bestBowler.overs
        }
      : null,
    turningPointOver: summary.turningPointOver
      ? {
          over: summary.turningPointOver.over,
          runs: summary.turningPointOver.runs,
          wickets: summary.turningPointOver.wickets,
          bowler: summary.turningPointOver.bowler || null
        }
      : null,
    source: summary.source,
    createdAt: summary.createdAt,
    updatedAt: summary.updatedAt
  };
}

export function ballView(ball) {
  return {
    type: "ball",
    id: ball._id.toString(),
    matchId: ball.matchId,
    matchNumber: ball.matchNumber,
    seq: ball.seq,
    innings: ball.innings,
    over: ball.over,
    ballInOver: ball.ballInOver,
    legal: ball.legal,
    runs: ball.runs,
    batRuns: ball.batRuns,
    extraType: ball.extraType,
    extraRuns: ball.extraRuns,
    wicket: ball.wicket,
    batter: ball.batter,
    bowler: ball.bowler,
    commentary: ball.commentary,
    commentarySource: ball.commentarySource,
    commentaryHi: ball.commentaryHi || null,
    commentaryHiSource: ball.commentaryHiSource || "template",
    scoreAfter: ball.scoreAfter,
    createdAt: ball.createdAt
  };
}
