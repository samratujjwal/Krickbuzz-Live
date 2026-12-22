import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { connectDb, disconnectDb } from "../server/src/db.js";
import { simulateOneBallForMatch } from "../server/src/engine/simulator.js";
import { ensureMatch } from "../server/src/engine/match-registry.js";
import {
  Ball,
  Counter,
  InningsSummary,
  Match,
  MatchResult,
  PlayerStats,
  Prediction
} from "../server/src/models.js";
import {
  PLAYER_BY_NAME,
  PLAYER_REGISTRY,
  aggregatePlayerStats,
  ensurePlayerStats,
  findKnownPlayer,
  playerStatsView,
  rankTopScorers,
  rankTopWicketTakers,
  refreshPlayerStats
} from "../server/src/services/player-stats.js";

const BASE_TIME = Date.UTC(2026, 11, 20, 10, 0, 0);

function ball(seq, matchNumber, innings, batter, bowler, batRuns, opts = {}) {
  const extraType = opts.extraType || "none";
  const extraRuns = opts.extraRuns || 0;
  return {
    matchId: opts.matchId || "demo",
    seq,
    matchNumber,
    innings,
    over: opts.over || 1,
    ballInOver: opts.ballInOver || 1,
    legal: opts.legal ?? extraType === "none",
    runs: opts.runs ?? batRuns + extraRuns,
    batRuns,
    extraType,
    extraRuns,
    wicket: Boolean(opts.wicket),
    batter,
    bowler,
    commentary: "Seeded ball.",
    createdAt: new Date(BASE_TIME + seq * 60000)
  };
}

function seededBalls() {
  return [
    ball(1, 1, 1, "Aarav Shah", "Veer Saxena", 4),
    ball(2, 1, 1, "Aarav Shah", "Veer Saxena", 6),
    ball(3, 1, 1, "Aarav Shah", "Veer Saxena", 0, { extraType: "wide", extraRuns: 1 }),
    ball(4, 1, 1, "Aarav Shah", "Veer Saxena", 2, { extraType: "noball", extraRuns: 1 }),
    ball(5, 1, 1, "Aarav Shah", "Veer Saxena", 1),
    ball(6, 1, 1, "Aarav Shah", "Veer Saxena", 0, { wicket: true }),
    ball(7, 1, 2, "Veer Saxena", "Aarav Shah", 4),
    ball(8, 1, 2, "Veer Saxena", "Aarav Shah", 0, { wicket: true }),
    ball(9, 1, 2, "Kabir Singh", "Aarav Shah", 6),
    ball(10, 1, 2, "Kabir Singh", "Aarav Shah", 0, { extraType: "wide", extraRuns: 1 }),
    ball(11, 1, 2, "Kabir Singh", "Aarav Shah", 4, { extraType: "noball", extraRuns: 1 }),
    ball(12, 1, 2, "Kabir Singh", "Aarav Shah", 2),
    ball(13, 2, 1, "Aarav Shah", "Veer Saxena", 6),
    ball(14, 2, 1, "Aarav Shah", "Veer Saxena", 6),
    ball(15, 2, 1, "Aarav Shah", "Veer Saxena", 2),
    ball(16, 2, 1, "Rohan Verma", "Veer Saxena", 4),
    ball(17, 2, 1, "Rohan Verma", "Veer Saxena", 0, { wicket: true }),
    ball(18, 2, 2, "Kabir Singh", "Aarav Shah", 1),
    ball(19, 2, 2, "Kabir Singh", "Aarav Shah", 0, { wicket: true })
  ];
}

function byName(stats, name) {
  return stats.find((entry) => entry.name === name);
}

function zeroPlayer(name, teamCode, teamName) {
  return {
    name,
    teamCode,
    teamName,
    matches: 0,
    inningsBatted: 0,
    inningsBowled: 0,
    batting: {
      runs: 0,
      ballsFaced: 0,
      fours: 0,
      sixes: 0,
      dismissals: 0,
      notOuts: 0,
      strikeRate: null,
      average: null,
      highestScore: null
    },
    bowling: {
      wickets: 0,
      legalBalls: 0,
      overs: "0.0",
      runsConceded: 0,
      economy: null,
      average: null,
      strikeRate: null
    },
    form: []
  };
}

async function clearDb() {
  await Promise.all([
    Ball.deleteMany({}),
    PlayerStats.deleteMany({}),
    Match.deleteMany({}),
    Counter.deleteMany({}),
    InningsSummary.deleteMany({}),
    MatchResult.deleteMany({}),
    Prediction.deleteMany({})
  ]);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(condition, description, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await condition()) return;
    await sleep(25);
  }
  if (await condition()) return;
  throw new Error(`Timed out waiting for: ${description}`);
}

beforeAll(async () => {
  await connectDb(process.env.TEST_MONGODB_URI || "");
  await PlayerStats.syncIndexes();
  await Ball.syncIndexes();
}, 180000);

beforeEach(clearDb);
afterEach(clearDb);

afterAll(async () => {
  await clearDb();
  await disconnectDb();
}, 60000);

describe("A7 player registry", () => {
  it("contains all 66 registry players exactly once across six teams", () => {
    expect(PLAYER_REGISTRY).toHaveLength(66);
    expect(new Set(PLAYER_REGISTRY.map((player) => player.name)).size).toBe(66);
    expect(PLAYER_BY_NAME.size).toBe(66);
    const counts = {};
    for (const player of PLAYER_REGISTRY) {
      counts[player.teamCode] = (counts[player.teamCode] || 0) + 1;
      expect(player.teamName).toBeTruthy();
    }
    expect(counts).toEqual({ MUM: 11, DEL: 11, BLR: 11, HYD: 11, KOL: 11, JAI: 11 });
    expect(PLAYER_BY_NAME.get("Aarav Shah")).toEqual({
      name: "Aarav Shah",
      teamCode: "MUM",
      teamName: "Mumbai Meteors"
    });
    expect(PLAYER_BY_NAME.get("Om Prakash Yadav")).toEqual({
      name: "Om Prakash Yadav",
      teamCode: "JAI",
      teamName: "Jaipur Jaguars"
    });
  });

  it("finds known players case-insensitively with collapsed whitespace", () => {
    expect(findKnownPlayer("Aarav Shah")?.name).toBe("Aarav Shah");
    expect(findKnownPlayer("aarav shah")?.name).toBe("Aarav Shah");
    expect(findKnownPlayer("  AARAV   SHAH  ")?.teamCode).toBe("MUM");
    expect(findKnownPlayer("Ghost Player")).toBeNull();
    expect(findKnownPlayer("")).toBeNull();
    expect(findKnownPlayer(null)).toBeNull();
    expect(findKnownPlayer(42)).toBeNull();
    expect(findKnownPlayer(undefined)).toBeNull();
  });
});

describe("A7 aggregation exact maths over two matches", () => {
  it("computes the hero batting and bowling figures exactly", () => {
    const stats = aggregatePlayerStats(seededBalls());
    expect(stats).toHaveLength(66);
    const aarav = byName(stats, "Aarav Shah");
    expect(aarav.teamCode).toBe("MUM");
    expect(aarav.teamName).toBe("Mumbai Meteors");
    expect(aarav.matches).toBe(2);
    expect(aarav.inningsBatted).toBe(2);
    expect(aarav.inningsBowled).toBe(2);
    expect(aarav.batting).toEqual({
      runs: 27,
      ballsFaced: 8,
      fours: 1,
      sixes: 3,
      dismissals: 1,
      notOuts: 1,
      strikeRate: 337.5,
      average: 27,
      highestScore: { runs: 14, notOut: true }
    });
    expect(aarav.bowling).toEqual({
      wickets: 2,
      legalBalls: 6,
      overs: "1.0",
      runsConceded: 19,
      economy: 19,
      average: 9.5,
      strikeRate: 3
    });
  });

  it("counts a same-match second innings once for matches and credits both roles", () => {
    const stats = aggregatePlayerStats(seededBalls());
    const veer = byName(stats, "Veer Saxena");
    expect(veer.matches).toBe(2);
    expect(veer.inningsBatted).toBe(1);
    expect(veer.inningsBowled).toBe(2);
    expect(veer.batting).toEqual({
      runs: 4,
      ballsFaced: 2,
      fours: 1,
      sixes: 0,
      dismissals: 1,
      notOuts: 0,
      strikeRate: 200,
      average: 4,
      highestScore: { runs: 4, notOut: false }
    });
    expect(veer.bowling).toEqual({
      wickets: 2,
      legalBalls: 9,
      overs: "1.3",
      runsConceded: 33,
      economy: 22,
      average: 16.5,
      strikeRate: 4.5
    });
  });

  it("excludes wides from balls faced, includes no-balls, and charges penalties to the bowler", () => {
    const stats = aggregatePlayerStats(seededBalls());
    const kabir = byName(stats, "Kabir Singh");
    expect(kabir.matches).toBe(2);
    expect(kabir.inningsBatted).toBe(2);
    expect(kabir.inningsBowled).toBe(0);
    expect(kabir.batting).toEqual({
      runs: 13,
      ballsFaced: 5,
      fours: 1,
      sixes: 1,
      dismissals: 1,
      notOuts: 1,
      strikeRate: 260,
      average: 13,
      highestScore: { runs: 12, notOut: true }
    });
    expect(kabir.bowling).toEqual({
      wickets: 0,
      legalBalls: 0,
      overs: "0.0",
      runsConceded: 0,
      economy: null,
      average: null,
      strikeRate: null
    });
    const rohan = byName(stats, "Rohan Verma");
    expect(rohan.matches).toBe(1);
    expect(rohan.batting).toEqual({
      runs: 4,
      ballsFaced: 2,
      fours: 1,
      sixes: 0,
      dismissals: 1,
      notOuts: 0,
      strikeRate: 200,
      average: 4,
      highestScore: { runs: 4, notOut: false }
    });
  });

  it("returns last-5 form newest first with exact per-innings shape", () => {
    const stats = aggregatePlayerStats(seededBalls());
    const aarav = byName(stats, "Aarav Shah");
    expect(aarav.form).toEqual([
      {
        matchId: "demo",
        matchNumber: 2,
        innings: 2,
        batting: null,
        bowling: { wickets: 1, legalBalls: 2, overs: "0.2", runsConceded: 1, economy: 3 }
      },
      {
        matchId: "demo",
        matchNumber: 2,
        innings: 1,
        batting: {
          runs: 14,
          ballsFaced: 3,
          fours: 0,
          sixes: 2,
          dismissed: false,
          notOut: true,
          strikeRate: 466.67
        },
        bowling: null
      },
      {
        matchId: "demo",
        matchNumber: 1,
        innings: 2,
        batting: null,
        bowling: { wickets: 1, legalBalls: 4, overs: "0.4", runsConceded: 18, economy: 27 }
      },
      {
        matchId: "demo",
        matchNumber: 1,
        innings: 1,
        batting: {
          runs: 13,
          ballsFaced: 5,
          fours: 1,
          sixes: 1,
          dismissed: true,
          notOut: false,
          strikeRate: 260
        },
        bowling: null
      }
    ]);
    const veer = byName(stats, "Veer Saxena");
    expect(veer.form.map((entry) => `${entry.matchNumber}:${entry.innings}`)).toEqual([
      "2:1",
      "1:2",
      "1:1"
    ]);
    expect(veer.form[1].batting).toEqual({
      runs: 4,
      ballsFaced: 2,
      fours: 1,
      sixes: 0,
      dismissed: true,
      notOut: false,
      strikeRate: 200
    });
    expect(veer.form[1].bowling).toBeNull();
    expect(veer.form[2].bowling).toEqual({
      wickets: 1,
      legalBalls: 4,
      overs: "0.4",
      runsConceded: 15,
      economy: 22.5
    });
  });

  it("gives an untouched player exact zeros and null rates", () => {
    const stats = aggregatePlayerStats(seededBalls());
    expect(byName(stats, "Om Prakash Yadav")).toEqual(
      zeroPlayer("Om Prakash Yadav", "JAI", "Jaipur Jaguars")
    );
    const empty = aggregatePlayerStats([]);
    expect(empty).toHaveLength(66);
    for (const entry of empty) {
      expect(entry.matches).toBe(0);
      expect(entry.batting.runs).toBe(0);
      expect(entry.batting.strikeRate).toBeNull();
      expect(entry.batting.average).toBeNull();
      expect(entry.batting.highestScore).toBeNull();
      expect(entry.bowling.economy).toBeNull();
      expect(entry.form).toEqual([]);
    }
    expect(aggregatePlayerStats(null)).toHaveLength(66);
    expect(aggregatePlayerStats(undefined)).toHaveLength(66);
  });

  it("truncates form to the five newest innings", () => {
    const balls = [1, 2, 3, 4, 5, 6, 7].map((matchNumber) =>
      ball(matchNumber, matchNumber, 1, "Aarav Shah", "Veer Saxena", matchNumber)
    );
    const aarav = byName(aggregatePlayerStats(balls), "Aarav Shah");
    expect(aarav.matches).toBe(7);
    expect(aarav.inningsBatted).toBe(7);
    expect(aarav.batting.runs).toBe(28);
    expect(aarav.batting.ballsFaced).toBe(7);
    expect(aarav.batting.notOuts).toBe(7);
    expect(aarav.batting.average).toBeNull();
    expect(aarav.batting.highestScore).toEqual({ runs: 7, notOut: true });
    expect(aarav.form).toHaveLength(5);
    expect(aarav.form.map((entry) => entry.matchNumber)).toEqual([7, 6, 5, 4, 3]);
    expect(aarav.form.map((entry) => entry.batting.runs)).toEqual([7, 6, 5, 4, 3]);
  });

  it("orders form by match and innings when timestamps tie", () => {
    const sameTime = new Date(BASE_TIME);
    const balls = [
      { ...ball(1, 1, 1, "Aarav Shah", "Veer Saxena", 1), createdAt: sameTime },
      { ...ball(2, 1, 2, "Aarav Shah", "Veer Saxena", 2), createdAt: sameTime },
      { ...ball(3, 2, 1, "Aarav Shah", "Veer Saxena", 3), createdAt: sameTime }
    ];
    const aarav = byName(aggregatePlayerStats(balls), "Aarav Shah");
    expect(aarav.form.map((entry) => `${entry.matchNumber}:${entry.innings}`)).toEqual([
      "2:1",
      "1:2",
      "1:1"
    ]);
  });

  it("distinguishes the same match number on different match ids", () => {
    const balls = [
      ball(1, 1, 1, "Aarav Shah", "Veer Saxena", 4, { matchId: "demo" }),
      ball(2, 1, 1, "Aarav Shah", "Veer Saxena", 6, { matchId: "match-2" })
    ];
    const aarav = byName(aggregatePlayerStats(balls), "Aarav Shah");
    expect(aarav.matches).toBe(2);
    expect(aarav.inningsBatted).toBe(2);
    expect(aarav.batting.runs).toBe(10);
    expect(aarav.form.map((entry) => entry.matchId)).toEqual(["match-2", "demo"]);
  });

  it("prefers a not-out innings over a dismissed one when highest scores tie", () => {
    const balls = [
      ball(1, 1, 1, "Aarav Shah", "Veer Saxena", 20),
      ball(2, 1, 1, "Aarav Shah", "Veer Saxena", 0, { wicket: true }),
      ball(3, 2, 1, "Aarav Shah", "Veer Saxena", 20),
      ball(4, 1, 1, "Rohan Verma", "Veer Saxena", 20),
      ball(5, 2, 1, "Rohan Verma", "Veer Saxena", 20),
      ball(6, 2, 1, "Rohan Verma", "Veer Saxena", 0, { wicket: true })
    ];
    const stats = aggregatePlayerStats(balls);
    const aarav = byName(stats, "Aarav Shah");
    expect(aarav.batting.dismissals).toBe(1);
    expect(aarav.batting.notOuts).toBe(1);
    expect(aarav.batting.highestScore).toEqual({ runs: 20, notOut: true });
    const rohan = byName(stats, "Rohan Verma");
    expect(rohan.batting.dismissals).toBe(1);
    expect(rohan.batting.notOuts).toBe(1);
    expect(rohan.batting.highestScore).toEqual({ runs: 20, notOut: true });
  });
});

describe("A7 null rates, rounding and unknown names", () => {
  it("returns null batting average when never dismissed and null strike rate with no balls faced", () => {
    const balls = [
      ball(1, 1, 1, "Ishaan Rao", "Rudra Pratap", 6),
      ball(2, 1, 1, "Ishaan Rao", "Rudra Pratap", 4),
      ball(3, 1, 1, "Dev Patel", "Rudra Pratap", 0, { extraType: "wide", extraRuns: 1 })
    ];
    const stats = aggregatePlayerStats(balls);
    const ishaan = byName(stats, "Ishaan Rao");
    expect(ishaan.batting).toEqual({
      runs: 10,
      ballsFaced: 2,
      fours: 1,
      sixes: 1,
      dismissals: 0,
      notOuts: 1,
      strikeRate: 500,
      average: null,
      highestScore: { runs: 10, notOut: true }
    });
    const dev = byName(stats, "Dev Patel");
    expect(dev.inningsBatted).toBe(1);
    expect(dev.batting).toEqual({
      runs: 0,
      ballsFaced: 0,
      fours: 0,
      sixes: 0,
      dismissals: 0,
      notOuts: 1,
      strikeRate: null,
      average: null,
      highestScore: { runs: 0, notOut: true }
    });
    expect(dev.form[0].batting.strikeRate).toBeNull();
    const rudra = byName(stats, "Rudra Pratap");
    expect(rudra.bowling).toEqual({
      wickets: 0,
      legalBalls: 2,
      overs: "0.2",
      runsConceded: 11,
      economy: 33,
      average: null,
      strikeRate: null
    });
  });

  it("rounds strike rate, averages and economy to two decimals", () => {
    const balls = [
      ball(1, 1, 1, "Aarav Shah", "Veer Saxena", 1),
      ball(2, 1, 1, "Aarav Shah", "Veer Saxena", 0),
      ball(3, 1, 1, "Aarav Shah", "Veer Saxena", 0, { wicket: true }),
      ball(4, 2, 1, "Aarav Shah", "Veer Saxena", 9),
      ball(5, 2, 1, "Aarav Shah", "Veer Saxena", 0, { wicket: true }),
      ball(6, 3, 1, "Aarav Shah", "Veer Saxena", 0, { wicket: true })
    ];
    const stats = aggregatePlayerStats(balls);
    const aarav = byName(stats, "Aarav Shah");
    expect(aarav.batting.runs).toBe(10);
    expect(aarav.batting.ballsFaced).toBe(6);
    expect(aarav.batting.dismissals).toBe(3);
    expect(aarav.batting.strikeRate).toBe(166.67);
    expect(aarav.batting.average).toBe(3.33);
    const veer = byName(stats, "Veer Saxena");
    expect(veer.bowling.legalBalls).toBe(6);
    expect(veer.bowling.overs).toBe("1.0");
    expect(veer.bowling.runsConceded).toBe(10);
    expect(veer.bowling.economy).toBe(10);
    expect(veer.bowling.average).toBe(3.33);
    expect(veer.bowling.strikeRate).toBe(2);
  });

  it("formats partial overs and economy from legal balls only", () => {
    const balls = Array.from({ length: 7 }, (_, index) =>
      ball(index + 1, 1, 1, "Aarav Shah", "Veer Saxena", index === 0 ? 7 : 0)
    );
    balls.push(
      ball(8, 1, 1, "Aarav Shah", "Veer Saxena", 0, { extraType: "wide", extraRuns: 1 })
    );
    const veer = byName(aggregatePlayerStats(balls), "Veer Saxena");
    expect(veer.bowling.legalBalls).toBe(7);
    expect(veer.bowling.overs).toBe("1.1");
    expect(veer.bowling.runsConceded).toBe(8);
    expect(veer.bowling.economy).toBe(6.86);
    expect(veer.form[0].bowling.overs).toBe("1.1");
  });

  it("ignores unknown ball names while crediting the known side", () => {
    const balls = [
      ball(1, 1, 1, "Ghost Player", "Veer Saxena", 6),
      ball(2, 1, 1, "Aarav Shah", "Nobody Here", 4),
      ball(3, 1, 1, "Ghost Player", "Nobody Here", 6),
      null,
      undefined
    ];
    const stats = aggregatePlayerStats(balls);
    expect(stats).toHaveLength(66);
    expect(byName(stats, "Ghost Player")).toBeUndefined();
    const veer = byName(stats, "Veer Saxena");
    expect(veer.bowling.runsConceded).toBe(6);
    expect(veer.bowling.legalBalls).toBe(1);
    expect(veer.inningsBowled).toBe(1);
    const aarav = byName(stats, "Aarav Shah");
    expect(aarav.batting.runs).toBe(4);
    expect(aarav.batting.fours).toBe(1);
    const totalRuns = stats.reduce((sum, entry) => sum + entry.batting.runs, 0);
    expect(totalRuns).toBe(4);
  });

  it("falls back to total runs conceded when bat and extra splits are absent", () => {
    const legacy = {
      matchId: "demo",
      seq: 1,
      matchNumber: 1,
      innings: 1,
      legal: true,
      runs: 3,
      wicket: false,
      batter: "Aarav Shah",
      bowler: "Veer Saxena",
      createdAt: new Date(BASE_TIME)
    };
    const veer = byName(aggregatePlayerStats([legacy]), "Veer Saxena");
    expect(veer.bowling.runsConceded).toBe(3);
    expect(veer.bowling.economy).toBe(18);
  });
});

describe("A7 ranking helpers", () => {
  it("ranks scorers by runs then strike rate and excludes zero-run players", () => {
    const stats = aggregatePlayerStats(seededBalls());
    const scorers = rankTopScorers(stats, 10);
    expect(scorers.map((entry) => entry.name)).toEqual([
      "Aarav Shah",
      "Kabir Singh",
      "Rohan Verma",
      "Veer Saxena"
    ]);
    expect(scorers[0]).toEqual({
      name: "Aarav Shah",
      teamCode: "MUM",
      teamName: "Mumbai Meteors",
      matches: 2,
      runs: 27,
      ballsFaced: 8,
      fours: 1,
      sixes: 3,
      strikeRate: 337.5,
      average: 27,
      notOuts: 1
    });
    expect(scorers[2].runs).toBe(4);
    expect(scorers[3].runs).toBe(4);
    expect(scorers[2].strikeRate).toBe(200);
    expect(scorers[3].strikeRate).toBe(200);
    expect(rankTopScorers(stats, 2)).toHaveLength(2);
    expect(rankTopScorers([], 10)).toEqual([]);
    expect(rankTopScorers(null, 10)).toEqual([]);
  });

  it("ranks wicket-takers by wickets then economy and excludes wicketless bowlers", () => {
    const balls = [
      ball(1, 1, 1, "Aarav Shah", "Veer Saxena", 6),
      ball(2, 1, 1, "Aarav Shah", "Veer Saxena", 0, { wicket: true }),
      ball(3, 1, 1, "Rohan Verma", "Veer Saxena", 0, { wicket: true }),
      ball(4, 1, 1, "Ishaan Rao", "Rudra Pratap", 1),
      ball(5, 1, 1, "Ishaan Rao", "Rudra Pratap", 0, { wicket: true }),
      ball(6, 1, 1, "Dev Patel", "Rudra Pratap", 0, { wicket: true }),
      ball(7, 1, 1, "Nikhil Menon", "Pranav Joshi", 0)
    ];
    const stats = aggregatePlayerStats(balls);
    const bowlers = rankTopWicketTakers(stats, 10);
    expect(bowlers.map((entry) => entry.name)).toEqual(["Rudra Pratap", "Veer Saxena"]);
    expect(bowlers[0].wickets).toBe(2);
    expect(bowlers[0].economy).toBe(2);
    expect(bowlers[1].wickets).toBe(2);
    expect(bowlers[1].economy).toBe(12);
    expect(bowlers[0]).toEqual({
      name: "Rudra Pratap",
      teamCode: "DEL",
      teamName: "Delhi Dynamos",
      matches: 1,
      wickets: 2,
      legalBalls: 3,
      overs: "0.3",
      runsConceded: 1,
      economy: 2,
      average: 0.5,
      strikeRate: 1.5
    });
    expect(rankTopWicketTakers([], 10)).toEqual([]);
    expect(rankTopWicketTakers(null, 10)).toEqual([]);
  });

  it("shapes a cached doc through playerStatsView with safe defaults", () => {
    expect(playerStatsView(null)).toBeNull();
    expect(playerStatsView({ name: "Aarav Shah" })).toEqual(
      zeroPlayer("Aarav Shah", "MUM", "Mumbai Meteors")
    );
  });
});

describe("A7 playerStats cache refresh and heal", () => {
  it("writes exactly 66 docs with source count and refreshedAt, idempotently", async () => {
    const balls = seededBalls();
    await Ball.insertMany(balls);
    const stats = await refreshPlayerStats();
    expect(stats).toHaveLength(66);
    expect(await PlayerStats.countDocuments({})).toBe(66);
    const docs = await PlayerStats.find({}).lean();
    expect(new Set(docs.map((doc) => doc.name)).size).toBe(66);
    for (const doc of docs) {
      expect(doc.sourceBallCount).toBe(balls.length);
      expect(doc.refreshedAt).toBeInstanceOf(Date);
    }
    const aaravDoc = docs.find((doc) => doc.name === "Aarav Shah");
    expect(aaravDoc.batting.runs).toBe(27);
    expect(aaravDoc.bowling.wickets).toBe(2);
    expect(aaravDoc.form).toHaveLength(4);
    expect(aaravDoc.form[0].matchNumber).toBe(2);
    const firstIds = new Map(docs.map((doc) => [doc.name, String(doc._id)]));
    await refreshPlayerStats();
    expect(await PlayerStats.countDocuments({})).toBe(66);
    const secondDocs = await PlayerStats.find({}).lean();
    for (const doc of secondDocs) {
      expect(String(doc._id)).toBe(firstIds.get(doc.name));
      expect(doc.sourceBallCount).toBe(balls.length);
    }
    expect(secondDocs.find((doc) => doc.name === "Aarav Shah").batting.runs).toBe(27);
  });

  it("heals an empty cache through ensurePlayerStats", async () => {
    await Ball.insertMany(seededBalls());
    expect(await PlayerStats.countDocuments({})).toBe(0);
    const stats = await ensurePlayerStats();
    expect(stats).toHaveLength(66);
    expect(byName(stats, "Aarav Shah").batting.runs).toBe(27);
    expect(await PlayerStats.countDocuments({})).toBe(66);
  });

  it("heals a partial cache missing registry players", async () => {
    await Ball.insertMany(seededBalls());
    await PlayerStats.create({
      name: "Aarav Shah",
      teamCode: "MUM",
      teamName: "Mumbai Meteors",
      matches: 99,
      sourceBallCount: 19,
      refreshedAt: new Date()
    });
    const stats = await ensurePlayerStats();
    expect(byName(stats, "Aarav Shah").matches).toBe(2);
    expect(byName(stats, "Aarav Shah").batting.runs).toBe(27);
    expect(await PlayerStats.countDocuments({})).toBe(66);
  });

  it("heals a stale cache after new balls arrive", async () => {
    await Ball.insertMany(seededBalls());
    await refreshPlayerStats();
    await Ball.create(ball(20, 2, 2, "Kabir Singh", "Aarav Shah", 6));
    const stale = await PlayerStats.findOne({ name: "Kabir Singh" }).lean();
    expect(stale.batting.runs).toBe(13);
    expect(stale.sourceBallCount).toBe(19);
    const stats = await ensurePlayerStats();
    expect(byName(stats, "Kabir Singh").batting.runs).toBe(19);
    expect(byName(stats, "Aarav Shah").bowling.runsConceded).toBe(25);
    const healed = await PlayerStats.findOne({ name: "Kabir Singh" }).lean();
    expect(healed.batting.runs).toBe(19);
    expect(healed.sourceBallCount).toBe(20);
  });

  it("serves a fresh complete cache without rewriting it", async () => {
    await Ball.insertMany(seededBalls());
    await refreshPlayerStats();
    const before = await PlayerStats.findOne({ name: "Aarav Shah" }).lean();
    const stats = await ensurePlayerStats();
    expect(byName(stats, "Aarav Shah").batting.runs).toBe(27);
    expect(byName(stats, "Aarav Shah").form).toHaveLength(4);
    const after = await PlayerStats.findOne({ name: "Aarav Shah" }).lean();
    expect(String(after._id)).toBe(String(before._id));
    expect(new Date(after.refreshedAt).getTime()).toBe(new Date(before.refreshedAt).getTime());
    expect(new Date(after.updatedAt).getTime()).toBe(new Date(before.updatedAt).getTime());
  });

  it("prunes a stray non-registry doc on refresh", async () => {
    await Ball.insertMany(seededBalls());
    await PlayerStats.create({
      name: "Ghost Player",
      teamCode: "XXX",
      teamName: "Ghost XI",
      matches: 99,
      sourceBallCount: 0,
      refreshedAt: null
    });
    expect(await PlayerStats.countDocuments({})).toBe(1);
    const stats = await refreshPlayerStats();
    expect(stats).toHaveLength(66);
    expect(byName(stats, "Ghost Player")).toBeUndefined();
    expect(await PlayerStats.countDocuments({})).toBe(66);
    expect(await PlayerStats.findOne({ name: "Ghost Player" }).lean()).toBeNull();
  });

  it("ignores and prunes a stray doc beside a fresh registry cache without recomputing", async () => {
    await Ball.insertMany(seededBalls());
    await refreshPlayerStats();
    await PlayerStats.create({
      name: "Ghost Player",
      teamCode: "XXX",
      teamName: "Ghost XI",
      matches: 99,
      sourceBallCount: 0,
      refreshedAt: null
    });
    expect(await PlayerStats.countDocuments({})).toBe(67);
    const before = await PlayerStats.findOne({ name: "Aarav Shah" }).lean();
    const stats = await ensurePlayerStats();
    expect(stats).toHaveLength(66);
    expect(byName(stats, "Ghost Player")).toBeUndefined();
    expect(byName(stats, "Aarav Shah").batting.runs).toBe(27);
    const after = await PlayerStats.findOne({ name: "Aarav Shah" }).lean();
    expect(new Date(after.refreshedAt).getTime()).toBe(new Date(before.refreshedAt).getTime());
    expect(new Date(after.updatedAt).getTime()).toBe(new Date(before.updatedAt).getTime());
    expect(await PlayerStats.countDocuments({})).toBe(66);
    expect(await PlayerStats.findOne({ name: "Ghost Player" }).lean()).toBeNull();
    const again = await ensurePlayerStats();
    expect(again).toHaveLength(66);
    const settled = await PlayerStats.findOne({ name: "Aarav Shah" }).lean();
    expect(new Date(settled.refreshedAt).getTime()).toBe(new Date(before.refreshedAt).getTime());
  });

  it("refreshes the cache from the innings-end simulator hook", async () => {
    const match = await ensureMatch("demo");
    match.matchNumber = 1;
    match.status = "live";
    match.breakTicksLeft = 0;
    match.result = null;
    match.firstInningsScore = null;
    match.firstInnings = null;
    match.pendingResult = null;
    match.pendingSummaries = [];
    match.currentSeq = 0;
    match.innings = {
      number: 1,
      battingTeamIndex: 0,
      runs: 40,
      wickets: 2,
      legalBalls: 119,
      strikerIndex: 0,
      nonStrikerIndex: 1,
      nextBatterIndex: 2,
      bowlerIndex: 10,
      thisOver: [],
      target: null,
      lastWicket: null
    };
    await match.save();
    expect(await PlayerStats.countDocuments({})).toBe(0);
    const saved = await simulateOneBallForMatch("demo", {
      batRuns: 0,
      extraType: "none",
      extraRuns: 0,
      wicket: false
    });
    expect(saved.batter).toBe("Aarav Shah");
    expect(saved.bowler).toBe("Veer Saxena");
    const advanced = await Match.findById("demo").lean();
    expect(advanced.status).toBe("innings_break");
    expect(advanced.innings.number).toBe(2);
    await waitFor(
      async () => (await PlayerStats.countDocuments({})) === 66,
      "playerStats refreshed at innings end"
    );
    const aarav = await PlayerStats.findOne({ name: "Aarav Shah" }).lean();
    expect(aarav.inningsBatted).toBe(1);
    expect(aarav.batting.ballsFaced).toBe(1);
    expect(aarav.batting.runs).toBe(0);
    expect(aarav.sourceBallCount).toBe(1);
    expect(aarav.refreshedAt).toBeInstanceOf(Date);
    const veer = await PlayerStats.findOne({ name: "Veer Saxena" }).lean();
    expect(veer.inningsBowled).toBe(1);
    expect(veer.bowling.legalBalls).toBe(1);
    expect(veer.bowling.runsConceded).toBe(0);
    await sleep(300);
  });
});
