import { TEAM_BY_CODE } from "../engine/teams.js";

export const FULL_INNINGS_LEGAL_BALLS = 120;
export const POINTS_PER_WIN = 2;
export const POINTS_PER_TIE = 1;

export function effectiveLegalBalls(innings) {
  if (!innings || !Number.isFinite(innings.legalBalls)) return null;
  if (innings.wickets === 10) {
    return Math.max(FULL_INNINGS_LEGAL_BALLS, innings.legalBalls);
  }
  return innings.legalBalls;
}

function emptyRow(teamCode, teamName) {
  return {
    teamCode,
    teamName: teamName || teamCode,
    played: 0,
    won: 0,
    lost: 0,
    tied: 0,
    points: 0,
    runsFor: 0,
    ballsFor: 0,
    runsAgainst: 0,
    ballsAgainst: 0
  };
}

function roundNetRunRate(value) {
  const rounded = Number(value.toFixed(3));
  return rounded === 0 ? 0 : rounded;
}

export function computePointsTable(results) {
  const rowsByCode = new Map();
  const rowFor = (teamCode, teamName) => {
    if (!rowsByCode.has(teamCode)) {
      const known = TEAM_BY_CODE.get(teamCode);
      rowsByCode.set(teamCode, emptyRow(teamCode, teamName || (known && known.name)));
    } else if (teamName) {
      rowsByCode.get(teamCode).teamName = teamName;
    }
    return rowsByCode.get(teamCode);
  };

  for (const result of Array.isArray(results) ? results : []) {
    if (!result) continue;
    const innings = Array.isArray(result.innings) ? result.innings : [];
    const teamCodes = Array.isArray(result.teamCodes) && result.teamCodes.length === 2
      ? result.teamCodes
      : innings.map((entry) => entry && entry.teamCode).filter(Boolean);
    const uniqueCodes = [...new Set(teamCodes)];
    if (uniqueCodes.length !== 2) continue;
    const [first, second] = uniqueCodes.map((code) => {
      const entry = innings.find((candidate) => candidate && candidate.teamCode === code);
      return rowFor(code, entry && entry.teamName);
    });
    first.played += 1;
    second.played += 1;
    if (result.tied || !result.winnerCode) {
      first.tied += 1;
      second.tied += 1;
      first.points += POINTS_PER_TIE;
      second.points += POINTS_PER_TIE;
    } else if (result.winnerCode === first.teamCode || result.winnerCode === second.teamCode) {
      const winner = result.winnerCode === first.teamCode ? first : second;
      const loser = winner === first ? second : first;
      winner.won += 1;
      winner.points += POINTS_PER_WIN;
      loser.lost += 1;
    }
    const pair = uniqueCodes.map((code) => innings.find((entry) => entry && entry.teamCode === code));
    if (pair.every((entry) => entry && Number.isFinite(entry.runs) && effectiveLegalBalls(entry) !== null)) {
      const [firstInnings, secondInnings] = pair;
      first.runsFor += firstInnings.runs;
      first.ballsFor += effectiveLegalBalls(firstInnings);
      first.runsAgainst += secondInnings.runs;
      first.ballsAgainst += effectiveLegalBalls(secondInnings);
      second.runsFor += secondInnings.runs;
      second.ballsFor += effectiveLegalBalls(secondInnings);
      second.runsAgainst += firstInnings.runs;
      second.ballsAgainst += effectiveLegalBalls(firstInnings);
    }
  }

  const table = [...rowsByCode.values()].map((row) => {
    const scoringRate = row.ballsFor > 0 ? row.runsFor / (row.ballsFor / 6) : null;
    const concedingRate = row.ballsAgainst > 0 ? row.runsAgainst / (row.ballsAgainst / 6) : null;
    const netRunRate = scoringRate === null || concedingRate === null
      ? 0
      : roundNetRunRate(scoringRate - concedingRate);
    return {
      teamCode: row.teamCode,
      teamName: row.teamName,
      played: row.played,
      won: row.won,
      lost: row.lost,
      tied: row.tied,
      points: row.points,
      netRunRate
    };
  });

  table.sort((a, b) =>
    b.points - a.points ||
    b.netRunRate - a.netRunRate ||
    b.won - a.won ||
    (a.teamCode < b.teamCode ? -1 : a.teamCode > b.teamCode ? 1 : 0)
  );

  return table.map((row, index) => ({ position: index + 1, ...row }));
}
