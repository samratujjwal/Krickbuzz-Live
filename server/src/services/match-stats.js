import { oversText } from "../engine/scoring.js";

function round2(value) {
  return value === null ? null : Number(value.toFixed(2));
}

function teamView(team) {
  return { code: team.code, name: team.name };
}

function battingTeamFor(inningsNumber, teams, balls, firstInningsBattingIndex) {
  const firstBatter = balls.length ? balls[0].batter : null;
  if (firstBatter) {
    const found = teams.findIndex((team) => team.players.includes(firstBatter));
    if (found >= 0) return found;
  }
  const firstIndex = firstInningsBattingIndex === 1 ? 1 : 0;
  return inningsNumber === 1 ? firstIndex : 1 - firstIndex;
}

function aggregateInnings(inningsNumber, teams, balls, firstInningsBattingIndex, target) {
  const battingIndex = battingTeamFor(inningsNumber, teams, balls, firstInningsBattingIndex);
  const battingTeam = teams[battingIndex];
  const bowlingTeam = teams[1 - battingIndex];
  const xiIndex = new Map(battingTeam.players.map((name, index) => [name, index]));

  const batters = new Map();
  const bowlers = new Map();
  const overs = new Map();
  const fallOfWickets = [];
  const partnerships = [];
  const extras = {
    total: 0,
    wides: 0,
    wideCount: 0,
    noBalls: 0,
    noBallCount: 0,
    byes: 0,
    legByes: 0
  };
  let totalRuns = 0;
  let totalWickets = 0;
  let legalBalls = 0;
  let crease = [null, null];
  let partnership = null;
  let vacantPartnerSince = null;
  let vacantPartnerPartnershipIndex = null;

  function batterEntry(name, seq) {
    let entry = batters.get(name);
    if (!entry) {
      entry = {
        name,
        firstSeq: seq,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        dismissed: false,
        dismissal: null
      };
      batters.set(name, entry);
    }
    return entry;
  }

  function bowlerEntry(name) {
    let entry = bowlers.get(name);
    if (!entry) {
      entry = { name, legalBalls: 0, runs: 0, wickets: 0, maidens: 0, overLog: new Map() };
      bowlers.set(name, entry);
    }
    return entry;
  }

  function startPartnership(seq) {
    partnership = {
      wicket: partnerships.length + 1,
      batters: [crease[0], crease[1]],
      runs: 0,
      balls: 0,
      startSeq: seq
    };
  }

  for (const ball of balls) {
    const batRuns = ball.batRuns || 0;
    const extraRuns = ball.extraRuns || 0;
    const ballRuns = typeof ball.runs === "number" ? ball.runs : batRuns + extraRuns;
    const seq = ball.seq || 0;
    let arrivalSeq = seq;
    const firstUnseen = battingTeam.players.find((name) => !batters.has(name));
    if (!batters.size && !partnership) {
      vacantPartnerSince = seq;
      vacantPartnerPartnershipIndex = partnerships.length;
    } else if (crease.includes(ball.batter)) {
      if (crease.includes(null) && vacantPartnerSince === null) {
        vacantPartnerSince = seq;
        vacantPartnerPartnershipIndex = partnerships.length;
      }
    } else if (crease.includes(null) && vacantPartnerSince !== null) {
      const newArrivalAtVacantCrease =
        !partnership &&
        crease.every((name) => name === null) &&
        ball.batter !== firstUnseen;
      if (!newArrivalAtVacantCrease) {
        arrivalSeq = vacantPartnerSince;
        for (
          let index = vacantPartnerPartnershipIndex;
          index < partnerships.length;
          index += 1
        ) {
          partnerships[index].batters = partnerships[index].batters.map(
            (name) => (name === null ? ball.batter : name)
          );
        }
        if (!partnership) {
          vacantPartnerSince = seq;
          vacantPartnerPartnershipIndex = partnerships.length;
        } else {
          vacantPartnerSince = null;
          vacantPartnerPartnershipIndex = null;
        }
      }
    }

    if (!crease.includes(ball.batter)) {
      const vacant = crease.indexOf(null);
      if (vacant >= 0) {
        crease[vacant] = ball.batter;
      } else {
        crease = [ball.batter, crease[1]];
      }
      if (!partnership) startPartnership(seq);
      partnership.batters = [crease[0], crease[1]];
    }
    if (!partnership) startPartnership(seq);

    const batter = batterEntry(ball.batter, arrivalSeq);
    batter.runs += batRuns;
    if (ball.extraType !== "wide") batter.balls += 1;
    if (batRuns === 4) batter.fours += 1;
    if (batRuns === 6) batter.sixes += 1;

    const bowler = bowlerEntry(ball.bowler);
    bowler.runs += batRuns + extraRuns;
    if (ball.legal) bowler.legalBalls += 1;
    if (ball.wicket) bowler.wickets += 1;
    let bowlerOver = bowler.overLog.get(ball.over);
    if (!bowlerOver) {
      bowlerOver = { legalBalls: 0, runs: 0 };
      bowler.overLog.set(ball.over, bowlerOver);
    }
    if (ball.legal) bowlerOver.legalBalls += 1;
    bowlerOver.runs += batRuns + extraRuns;

    if (ball.extraType === "wide") {
      extras.wides += extraRuns;
      extras.wideCount += 1;
    }
    if (ball.extraType === "noball") {
      extras.noBalls += extraRuns;
      extras.noBallCount += 1;
    }
    extras.total += extraRuns;

    totalRuns += ballRuns;
    if (ball.legal) legalBalls += 1;

    let overEntry = overs.get(ball.over);
    if (!overEntry) {
      overEntry = { over: ball.over, runs: 0, wickets: 0 };
      overs.set(ball.over, overEntry);
    }
    overEntry.runs += ballRuns;
    if (ball.wicket) overEntry.wickets += 1;

    partnership.runs += ballRuns;
    if (ball.extraType !== "wide") partnership.balls += 1;

    if (ball.wicket) {
      totalWickets += 1;
      batter.dismissed = true;
      batter.dismissal = `b ${ball.bowler}`;
      fallOfWickets.push({
        wicket: totalWickets,
        score: totalRuns,
        batter: ball.batter,
        over: oversText(legalBalls)
      });
      partnerships.push(partnership);
      partnership = null;
      crease = crease.map((name) => (name === ball.batter ? null : name));
    }
  }
  if (partnership) partnerships.push(partnership);

  const unresolvedPartner = crease.includes(null) && balls.length > 0
    ? battingTeam.players.find((name) => !batters.has(name))
    : null;
  if (unresolvedPartner && totalWickets <= 10) {
    const partnerSeq = vacantPartnerSince !== null
      ? vacantPartnerSince
      : partnerships.length
        ? partnerships[partnerships.length - 1].startSeq
        : balls[0].seq || 0;
    batterEntry(unresolvedPartner, partnerSeq);
    crease = crease.map((name) => (name === null ? unresolvedPartner : name));
    const firstPartnershipIndex = vacantPartnerPartnershipIndex === null
      ? 0
      : vacantPartnerPartnershipIndex;
    for (let index = firstPartnershipIndex; index < partnerships.length; index += 1) {
      partnerships[index].batters = partnerships[index].batters.map(
        (name) => (name === null ? unresolvedPartner : name)
      );
    }
  }

  const batting = [...batters.values()]
    .sort((a, b) =>
      a.firstSeq - b.firstSeq ||
      (xiIndex.get(a.name) ?? 99) - (xiIndex.get(b.name) ?? 99) ||
      a.name.localeCompare(b.name)
    )
    .map((entry, index) => ({
      order: index + 1,
      name: entry.name,
      runs: entry.runs,
      balls: entry.balls,
      fours: entry.fours,
      sixes: entry.sixes,
      strikeRate: entry.balls > 0 ? round2((entry.runs / entry.balls) * 100) : null,
      dismissal: entry.dismissed ? entry.dismissal : "not out",
      notOut: !entry.dismissed,
      didNotBat: false
    }));

  const didNotBat = battingTeam.players.filter((name) => !batters.has(name));

  const bowling = [...bowlers.values()].map((entry) => {
    let maidens = 0;
    for (const overLog of entry.overLog.values()) {
      if (overLog.legalBalls === 6 && overLog.runs === 0) maidens += 1;
    }
    return {
      name: entry.name,
      overs: oversText(entry.legalBalls),
      legalBalls: entry.legalBalls,
      maidens,
      runs: entry.runs,
      wickets: entry.wickets,
      economy: entry.legalBalls > 0 ? round2(entry.runs / (entry.legalBalls / 6)) : null
    };
  });

  const maxOver = overs.size ? Math.max(...overs.keys()) : 0;
  const manhattan = [];
  const worm = [{ over: 0, runs: 0, wickets: 0 }];
  let cumulativeRuns = 0;
  let cumulativeWickets = 0;
  for (let over = 1; over <= maxOver; over += 1) {
    const entry = overs.get(over) || { over, runs: 0, wickets: 0 };
    manhattan.push({ over, runs: entry.runs, wickets: entry.wickets });
    cumulativeRuns += entry.runs;
    cumulativeWickets += entry.wickets;
    worm.push({ over, runs: cumulativeRuns, wickets: cumulativeWickets });
  }

  return {
    innings: inningsNumber,
    battingTeam: teamView(battingTeam),
    bowlingTeam: teamView(bowlingTeam),
    target: inningsNumber === 2 ? target ?? null : null,
    total: {
      runs: totalRuns,
      wickets: totalWickets,
      legalBalls,
      overs: oversText(legalBalls),
      runRate: legalBalls > 0 ? round2(totalRuns / (legalBalls / 6)) : null
    },
    batting,
    didNotBat,
    bowling,
    extras,
    fallOfWickets,
    partnerships: partnerships.map((entry) => ({
      wicket: entry.wicket,
      batters: entry.batters
        .filter(Boolean)
        .sort((a, b) =>
          (batters.get(a)?.firstSeq ?? 0) - (batters.get(b)?.firstSeq ?? 0) ||
          (xiIndex.get(a) ?? 99) - (xiIndex.get(b) ?? 99)
        ),
      runs: entry.runs,
      balls: entry.balls
    })),
    manhattan,
    worm
  };
}

export function aggregateMatchStats({ matchId, matchNumber, status, currentInnings, teams, firstInningsBattingIndex, target, balls }) {
  const sorted = [...(balls || [])].sort((a, b) => (a.seq || 0) - (b.seq || 0));
  return {
    matchId,
    matchNumber,
    status: status || "live",
    currentInnings: currentInnings || 1,
    innings: [1, 2].map((inningsNumber) =>
      aggregateInnings(
        inningsNumber,
        teams,
        sorted.filter((ball) => ball.innings === inningsNumber),
        firstInningsBattingIndex,
        target
      )
    )
  };
}
