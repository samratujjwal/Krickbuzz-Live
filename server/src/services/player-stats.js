import { Ball, PlayerStats } from "../models.js";
import { TEAM_POOL } from "../engine/teams.js";
import { oversText } from "../engine/scoring.js";

export const PLAYER_REGISTRY = TEAM_POOL.flatMap((team) =>
  team.players.map((name) => ({ name, teamCode: team.code, teamName: team.name }))
);

export const PLAYER_BY_NAME = new Map(PLAYER_REGISTRY.map((player) => [player.name, player]));

const PLAYER_BY_LOWER_NAME = new Map(
  PLAYER_REGISTRY.map((player) => [player.name.toLowerCase(), player])
);

export function findKnownPlayer(name) {
  if (typeof name !== "string") return null;
  const normalized = name.trim().replace(/\s+/g, " ").toLowerCase();
  return PLAYER_BY_LOWER_NAME.get(normalized) || null;
}

function round2(value) {
  return value === null ? null : Number(value.toFixed(2));
}

function runsConcededFor(ball) {
  if (typeof ball.batRuns === "number" || typeof ball.extraRuns === "number") {
    return (ball.batRuns || 0) + (ball.extraRuns || 0);
  }
  return ball.runs || 0;
}

function emptyAccumulator(player) {
  return {
    name: player.name,
    teamCode: player.teamCode,
    teamName: player.teamName,
    matchKeys: new Set(),
    inningsByKey: new Map(),
    batting: {
      runs: 0,
      ballsFaced: 0,
      fours: 0,
      sixes: 0,
      dismissals: 0
    },
    bowling: {
      wickets: 0,
      legalBalls: 0,
      runsConceded: 0
    }
  };
}

function inningsEntry(accumulator, ball) {
  const matchId = ball.matchId || "unknown";
  const matchNumber = ball.matchNumber || 1;
  const innings = ball.innings || 1;
  accumulator.matchKeys.add(`${matchId}:${matchNumber}`);
  const key = `${matchId}:${matchNumber}:${innings}`;
  let entry = accumulator.inningsByKey.get(key);
  if (!entry) {
    entry = {
      matchId,
      matchNumber,
      innings,
      batting: null,
      bowling: null,
      lastCreatedAtMs: 0,
      maxSeq: 0
    };
    accumulator.inningsByKey.set(key, entry);
  }
  const createdAtMs = ball.createdAt ? new Date(ball.createdAt).getTime() : 0;
  if (Number.isFinite(createdAtMs) && createdAtMs > entry.lastCreatedAtMs) {
    entry.lastCreatedAtMs = createdAtMs;
  }
  if ((ball.seq || 0) > entry.maxSeq) entry.maxSeq = ball.seq || 0;
  return entry;
}

function applyBattingBall(accumulator, ball) {
  const entry = inningsEntry(accumulator, ball);
  if (!entry.batting) {
    entry.batting = { runs: 0, ballsFaced: 0, fours: 0, sixes: 0, dismissed: false };
  }
  const batRuns = ball.batRuns || 0;
  accumulator.batting.runs += batRuns;
  entry.batting.runs += batRuns;
  if (ball.extraType !== "wide") {
    accumulator.batting.ballsFaced += 1;
    entry.batting.ballsFaced += 1;
  }
  if (batRuns === 4) {
    accumulator.batting.fours += 1;
    entry.batting.fours += 1;
  }
  if (batRuns === 6) {
    accumulator.batting.sixes += 1;
    entry.batting.sixes += 1;
  }
  if (ball.wicket) {
    accumulator.batting.dismissals += 1;
    entry.batting.dismissed = true;
  }
}

function applyBowlingBall(accumulator, ball) {
  const entry = inningsEntry(accumulator, ball);
  if (!entry.bowling) {
    entry.bowling = { wickets: 0, legalBalls: 0, runsConceded: 0 };
  }
  const conceded = runsConcededFor(ball);
  accumulator.bowling.runsConceded += conceded;
  entry.bowling.runsConceded += conceded;
  if (ball.legal) {
    accumulator.bowling.legalBalls += 1;
    entry.bowling.legalBalls += 1;
  }
  if (ball.wicket) {
    accumulator.bowling.wickets += 1;
    entry.bowling.wickets += 1;
  }
}

function battingFormView(batting) {
  if (!batting) return null;
  return {
    runs: batting.runs,
    ballsFaced: batting.ballsFaced,
    fours: batting.fours,
    sixes: batting.sixes,
    dismissed: batting.dismissed,
    notOut: !batting.dismissed,
    strikeRate: batting.ballsFaced > 0 ? round2((batting.runs / batting.ballsFaced) * 100) : null
  };
}

function bowlingFormView(bowling) {
  if (!bowling) return null;
  return {
    wickets: bowling.wickets,
    legalBalls: bowling.legalBalls,
    overs: oversText(bowling.legalBalls),
    runsConceded: bowling.runsConceded,
    economy: bowling.legalBalls > 0 ? round2(bowling.runsConceded / (bowling.legalBalls / 6)) : null
  };
}

function compareInningsNewestFirst(a, b) {
  return (
    b.lastCreatedAtMs - a.lastCreatedAtMs ||
    b.matchNumber - a.matchNumber ||
    b.innings - a.innings ||
    b.maxSeq - a.maxSeq ||
    String(b.matchId).localeCompare(String(a.matchId))
  );
}

function finalizeAccumulator(accumulator) {
  const inningsEntries = [...accumulator.inningsByKey.values()];
  const battingEntries = inningsEntries.filter((entry) => entry.batting);
  const bowlingEntries = inningsEntries.filter((entry) => entry.bowling);
  const notOuts = battingEntries.filter((entry) => !entry.batting.dismissed).length;
  const highest = battingEntries.reduce((best, entry) => {
    const notOut = !entry.batting.dismissed;
    if (
      !best ||
      entry.batting.runs > best.runs ||
      (entry.batting.runs === best.runs && notOut && !best.notOut)
    ) {
      return { runs: entry.batting.runs, notOut };
    }
    return best;
  }, null);
  const batting = accumulator.batting;
  const bowling = accumulator.bowling;
  return {
    name: accumulator.name,
    teamCode: accumulator.teamCode,
    teamName: accumulator.teamName,
    matches: accumulator.matchKeys.size,
    inningsBatted: battingEntries.length,
    inningsBowled: bowlingEntries.length,
    batting: {
      runs: batting.runs,
      ballsFaced: batting.ballsFaced,
      fours: batting.fours,
      sixes: batting.sixes,
      dismissals: batting.dismissals,
      notOuts,
      strikeRate: batting.ballsFaced > 0 ? round2((batting.runs / batting.ballsFaced) * 100) : null,
      average: batting.dismissals > 0 ? round2(batting.runs / batting.dismissals) : null,
      highestScore: highest
    },
    bowling: {
      wickets: bowling.wickets,
      legalBalls: bowling.legalBalls,
      overs: oversText(bowling.legalBalls),
      runsConceded: bowling.runsConceded,
      economy: bowling.legalBalls > 0 ? round2(bowling.runsConceded / (bowling.legalBalls / 6)) : null,
      average: bowling.wickets > 0 ? round2(bowling.runsConceded / bowling.wickets) : null,
      strikeRate: bowling.wickets > 0 ? round2(bowling.legalBalls / bowling.wickets) : null
    },
    form: [...inningsEntries]
      .sort(compareInningsNewestFirst)
      .slice(0, 5)
      .map((entry) => ({
        matchId: entry.matchId,
        matchNumber: entry.matchNumber,
        innings: entry.innings,
        batting: battingFormView(entry.batting),
        bowling: bowlingFormView(entry.bowling)
      }))
  };
}

export function aggregatePlayerStats(balls) {
  const accumulators = new Map(
    PLAYER_REGISTRY.map((player) => [player.name, emptyAccumulator(player)])
  );
  for (const ball of balls || []) {
    if (!ball) continue;
    const batter = accumulators.get(ball.batter);
    if (batter) applyBattingBall(batter, ball);
    const bowler = accumulators.get(ball.bowler);
    if (bowler) applyBowlingBall(bowler, ball);
  }
  return PLAYER_REGISTRY.map((player) => finalizeAccumulator(accumulators.get(player.name)));
}

export function playerStatsView(doc) {
  if (!doc) return null;
  const known = PLAYER_BY_NAME.get(doc.name);
  return {
    name: doc.name,
    teamCode: doc.teamCode || (known ? known.teamCode : null),
    teamName: doc.teamName || (known ? known.teamName : null),
    matches: doc.matches || 0,
    inningsBatted: doc.inningsBatted || 0,
    inningsBowled: doc.inningsBowled || 0,
    batting: {
      runs: doc.batting?.runs || 0,
      ballsFaced: doc.batting?.ballsFaced || 0,
      fours: doc.batting?.fours || 0,
      sixes: doc.batting?.sixes || 0,
      dismissals: doc.batting?.dismissals || 0,
      notOuts: doc.batting?.notOuts || 0,
      strikeRate: doc.batting?.strikeRate ?? null,
      average: doc.batting?.average ?? null,
      highestScore: doc.batting?.highestScore || null
    },
    bowling: {
      wickets: doc.bowling?.wickets || 0,
      legalBalls: doc.bowling?.legalBalls || 0,
      overs: doc.bowling?.overs || "0.0",
      runsConceded: doc.bowling?.runsConceded || 0,
      economy: doc.bowling?.economy ?? null,
      average: doc.bowling?.average ?? null,
      strikeRate: doc.bowling?.strikeRate ?? null
    },
    form: Array.isArray(doc.form) ? doc.form : []
  };
}

let refreshInFlight = null;

export function refreshPlayerStats() {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    const balls = await Ball.find({})
      .select("matchId matchNumber innings seq batter bowler batRuns extraRuns extraType legal wicket runs createdAt")
      .lean();
    const stats = aggregatePlayerStats(balls);
    const refreshedAt = new Date();
    await PlayerStats.bulkWrite(
      stats.map((entry) => ({
        updateOne: {
          filter: { name: entry.name },
          update: {
            $set: {
              ...entry,
              sourceBallCount: balls.length,
              refreshedAt
            }
          },
          upsert: true
        }
      })),
      { ordered: false }
    );
    await PlayerStats.deleteMany({
      name: { $nin: PLAYER_REGISTRY.map((player) => player.name) }
    });
    return stats;
  })();
  return refreshInFlight.finally(() => {
    refreshInFlight = null;
  });
}

export async function ensurePlayerStats() {
  const [ballCount, cached] = await Promise.all([
    Ball.countDocuments({}),
    PlayerStats.find({}).lean()
  ]);
  const registryCached = cached.filter((doc) => PLAYER_BY_NAME.has(doc.name));
  const strayNames = cached
    .filter((doc) => !PLAYER_BY_NAME.has(doc.name))
    .map((doc) => doc.name);
  const cachedNames = new Set(registryCached.map((doc) => doc.name));
  const complete = PLAYER_REGISTRY.every((player) => cachedNames.has(player.name));
  const fresh = complete && registryCached.every(
    (doc) => doc.sourceBallCount === ballCount && doc.refreshedAt
  );
  if (fresh) {
    if (strayNames.length > 0) {
      await PlayerStats.deleteMany({ name: { $in: strayNames } });
    }
    const byName = new Map(registryCached.map((doc) => [doc.name, doc]));
    return PLAYER_REGISTRY.map((player) => playerStatsView(byName.get(player.name)));
  }
  return refreshPlayerStats();
}

export function rankTopScorers(stats, limit) {
  return [...(stats || [])]
    .filter((entry) => entry.batting && entry.batting.runs > 0)
    .sort((a, b) =>
      b.batting.runs - a.batting.runs ||
      (b.batting.strikeRate ?? -1) - (a.batting.strikeRate ?? -1) ||
      a.batting.ballsFaced - b.batting.ballsFaced ||
      a.name.localeCompare(b.name)
    )
    .slice(0, limit)
    .map((entry) => ({
      name: entry.name,
      teamCode: entry.teamCode,
      teamName: entry.teamName,
      matches: entry.matches,
      runs: entry.batting.runs,
      ballsFaced: entry.batting.ballsFaced,
      fours: entry.batting.fours,
      sixes: entry.batting.sixes,
      strikeRate: entry.batting.strikeRate,
      average: entry.batting.average,
      notOuts: entry.batting.notOuts
    }));
}

export function rankTopWicketTakers(stats, limit) {
  return [...(stats || [])]
    .filter((entry) => entry.bowling && entry.bowling.wickets > 0)
    .sort((a, b) =>
      b.bowling.wickets - a.bowling.wickets ||
      (a.bowling.economy ?? Number.POSITIVE_INFINITY) -
        (b.bowling.economy ?? Number.POSITIVE_INFINITY) ||
      a.bowling.runsConceded - b.bowling.runsConceded ||
      a.name.localeCompare(b.name)
    )
    .slice(0, limit)
    .map((entry) => ({
      name: entry.name,
      teamCode: entry.teamCode,
      teamName: entry.teamName,
      matches: entry.matches,
      wickets: entry.bowling.wickets,
      legalBalls: entry.bowling.legalBalls,
      overs: entry.bowling.overs,
      runsConceded: entry.bowling.runsConceded,
      economy: entry.bowling.economy,
      average: entry.bowling.average,
      strikeRate: entry.bowling.strikeRate
    }));
}
