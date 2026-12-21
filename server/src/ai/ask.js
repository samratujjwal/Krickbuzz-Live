import { Ball } from "../models.js";
import { matchView } from "../views.js";
import { llmComplete, validateNumbers } from "./gateway.js";

const REFUSAL = "I can only answer from this match's stored ball-by-ball data, and that information is not in it.";

const UNANSWERABLE = [
  /weather|rain|temperature|humidity/,
  /who will win|will .* win|predict|prediction|favourite|favorite|chances of winning/,
  /\bage\b|born|height|weight|salary|wife|family|hometown|nationality/,
  /toss|pitch report|crowd|attendance|stadium|ticket/,
  /injur|fitness|playing xi|lineup|next match|schedule|points table|standings/,
  /umpire|referee|coach|captain of|owner|sponsor/
];

async function aggregates(match) {
  const scope = {
    matchId: match._id,
    matchNumber: match.matchNumber,
    innings: match.innings.number
  };
  const [boundaries, topScorer, topBowler] = await Promise.all([
    Ball.aggregate([
      { $match: scope },
      {
        $group: {
          _id: null,
          fours: { $sum: { $cond: [{ $eq: ["$batRuns", 4] }, 1, 0] } },
          sixes: { $sum: { $cond: [{ $eq: ["$batRuns", 6] }, 1, 0] } },
          balls: { $sum: 1 }
        }
      }
    ]),
    Ball.aggregate([
      { $match: scope },
      {
        $group: {
          _id: "$batter",
          runs: { $sum: "$batRuns" },
          ballsFaced: { $sum: { $cond: [{ $eq: ["$extraType", "wide"] }, 0, 1] } },
          fours: { $sum: { $cond: [{ $eq: ["$batRuns", 4] }, 1, 0] } },
          sixes: { $sum: { $cond: [{ $eq: ["$batRuns", 6] }, 1, 0] } }
        }
      },
      { $sort: { runs: -1, ballsFaced: 1 } },
      { $limit: 1 }
    ]),
    Ball.aggregate([
      { $match: scope },
      {
        $group: {
          _id: "$bowler",
          wickets: { $sum: { $cond: ["$wicket", 1, 0] } },
          runsConceded: { $sum: "$runs" },
          legalBalls: { $sum: { $cond: ["$legal", 1, 0] } }
        }
      },
      { $sort: { wickets: -1, runsConceded: 1 } },
      { $limit: 1 }
    ])
  ]);
  return {
    fours: boundaries[0]?.fours || 0,
    sixes: boundaries[0]?.sixes || 0,
    topScorer: topScorer[0] || null,
    topBowler: topBowler[0] || null
  };
}

function intentAnswer(question, match, view, agg) {
  const q = question.toLowerCase();
  const score = view.score;
  const batting = view.teams.find((team) => team.code === view.battingTeam)?.name || view.battingTeam;

  if (UNANSWERABLE.some((pattern) => pattern.test(q))) return null;

  if (/required run rate|rrr/.test(q)) {
    if (!score.target || score.ballsLeft <= 0) return null;
    const rrr = Number((score.runsNeeded / (score.ballsLeft / 6)).toFixed(2));
    return {
      answer: `${batting} need ${score.runsNeeded} runs off ${score.ballsLeft} balls, a required run rate of ${rrr}.`,
      numbers: [score.runsNeeded, score.ballsLeft, rrr]
    };
  }
  if (/run rate|crr|scoring rate/.test(q)) {
    return {
      answer: `The current run rate is ${score.crr}, with ${batting} at ${score.runs}/${score.wickets} in ${score.overs} overs.`,
      numbers: [score.crr, score.runs, score.wickets, ...score.overs.split(".")]
    };
  }
  if (/target|runs needed|need to win|balls left|balls remaining/.test(q)) {
    if (!score.target) {
      return {
        answer: `There is no target yet. ${batting} are batting first at ${score.runs}/${score.wickets} in ${score.overs} overs.`,
        numbers: [score.runs, score.wickets, ...score.overs.split(".")]
      };
    }
    return {
      answer: `The target is ${score.target}. ${batting} need ${score.runsNeeded} more runs off ${score.ballsLeft} balls.`,
      numbers: [score.target, score.runsNeeded, score.ballsLeft]
    };
  }
  if (/how many (fours|4s)|fours.*(hit|so far)|number of fours/.test(q)) {
    return {
      answer: `${agg.fours} fours have been hit in this innings so far.`,
      numbers: [agg.fours]
    };
  }
  if (/how many (sixes|6s)|sixes.*(hit|so far)|number of sixes/.test(q)) {
    return {
      answer: `${agg.sixes} sixes have been hit in this innings so far.`,
      numbers: [agg.sixes]
    };
  }
  if (/boundar/.test(q)) {
    return {
      answer: `This innings has ${agg.fours} fours and ${agg.sixes} sixes, ${agg.fours + agg.sixes} boundaries in total.`,
      numbers: [agg.fours, agg.sixes, agg.fours + agg.sixes]
    };
  }
  if (/top scorer|highest scorer|most runs|leading scorer/.test(q)) {
    if (!agg.topScorer) return null;
    const top = agg.topScorer;
    return {
      answer: `${top._id} is the top scorer in this innings with ${top.runs} runs off ${top.ballsFaced} balls, including ${top.fours} fours and ${top.sixes} sixes.`,
      numbers: [top.runs, top.ballsFaced, top.fours, top.sixes]
    };
  }
  if (/most wickets|best bowler|leading wicket|top bowler/.test(q)) {
    if (!agg.topBowler) return null;
    const top = agg.topBowler;
    return {
      answer: `${top._id} leads the bowling in this innings with ${top.wickets} wickets for ${top.runsConceded} runs.`,
      numbers: [top.wickets, top.runsConceded]
    };
  }
  if (/last wicket|who got out|recent wicket/.test(q)) {
    if (!view.lastWicket) {
      return { answer: "No wicket has fallen in this innings yet.", numbers: [] };
    }
    return {
      answer: `The last wicket: ${view.lastWicket}.`,
      numbers: view.lastWicket.match(/\d+(?:\.\d+)?/g) || []
    };
  }
  if (/wickets (have )?fallen|wickets down|wickets lost|how many wickets/.test(q)) {
    return {
      answer: `${score.wickets} wickets have fallen. ${batting} are ${score.runs}/${score.wickets}.`,
      numbers: [score.wickets, score.runs]
    };
  }
  if (/this over|current over/.test(q)) {
    const chips = view.thisOver.length ? view.thisOver.join(", ") : "no balls yet";
    const runs = view.thisOver.reduce((sum, chip) => {
      if (chip === "W") return sum;
      if (chip === "wd" || chip === "nb") return sum + 1;
      return sum + (parseInt(chip, 10) || 0);
    }, 0);
    return {
      answer: `This over so far: ${chips}. That is ${runs} runs in the over.`,
      numbers: [runs, ...view.thisOver.map((chip) => parseInt(chip, 10)).filter(Number.isFinite)]
    };
  }
  if (/projected|projection/.test(q)) {
    if (score.projected === null) return null;
    return {
      answer: `At the current run rate of ${score.crr}, the projected score is ${score.projected}.`,
      numbers: [score.crr, score.projected]
    };
  }
  if (/first innings/.test(q)) {
    if (!view.firstInningsScore) {
      return {
        answer: `The first innings is still in progress: ${batting} are ${score.runs}/${score.wickets} in ${score.overs} overs.`,
        numbers: [score.runs, score.wickets, ...score.overs.split(".")]
      };
    }
    return {
      answer: `The first innings finished at ${view.firstInningsScore}.`,
      numbers: view.firstInningsScore.match(/\d+(?:\.\d+)?/g) || []
    };
  }
  if (/who is batting|batsmen|batters|on strike|striker/.test(q)) {
    return {
      answer: `${view.striker} is on strike and ${view.nonStriker} is at the other end for ${batting}.`,
      numbers: []
    };
  }
  if (/who is bowling|bowler/.test(q)) {
    return { answer: `${view.bowler} is bowling.`, numbers: [] };
  }
  if (/who won|result|won the match/.test(q)) {
    if (!view.result) return null;
    return {
      answer: view.result + ".",
      numbers: view.result.match(/\d+(?:\.\d+)?/g) || []
    };
  }
  if (/overs|how many balls/.test(q)) {
    return {
      answer: `${score.overs} overs have been bowled in this innings, ${score.legalBalls} legal balls.`,
      numbers: [...score.overs.split("."), score.legalBalls]
    };
  }
  if (/score|total|runs/.test(q)) {
    const targetText = score.target ? ` Chasing ${score.target}, they need ${score.runsNeeded} off ${score.ballsLeft} balls.` : "";
    return {
      answer: `${batting} are ${score.runs}/${score.wickets} in ${score.overs} overs.${targetText}`,
      numbers: [score.runs, score.wickets, ...score.overs.split("."), score.target, score.runsNeeded, score.ballsLeft].filter((value) => value !== null && value !== undefined)
    };
  }
  return null;
}

export async function askMatch(match, question) {
  const view = matchView(match);
  const basedOn = {
    overs: view.score.overs,
    score: `${view.score.runs}/${view.score.wickets}`,
    matchNumber: view.matchNumber,
    innings: view.innings
  };
  const agg = await aggregates(match);
  const result = intentAnswer(question, match, view, agg);
  if (!result) {
    return { answer: REFUSAL, grounded: false, basedOn };
  }
  let answer = result.answer;
  const phrased = await llmComplete([
    "Rewrite this cricket match answer in one or two natural sentences.",
    "Keep every number exactly as given. Do not add any new number, name, or fact.",
    `Answer: ${result.answer}`
  ].join("\n"));
  if (phrased) {
    const line = phrased.trim().replace(/\s+/g, " ");
    if (line.length <= 300 && validateNumbers(line, result.numbers)) {
      answer = line;
    }
  }
  return { answer, grounded: true, basedOn };
}
