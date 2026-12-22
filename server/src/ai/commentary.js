import { Ball } from "../models.js";
import { llmComplete, validateNumbers } from "./gateway.js";
import { teamsForMatch } from "../engine/match-registry.js";

const MILESTONES = [50, 100, 150, 200, 250];

export function isBigMoment(ball) {
  if (ball.wicket || ball.batRuns === 4 || ball.batRuns === 6) return true;
  const before = ball.scoreAfter.runs - ball.runs;
  return MILESTONES.some((mark) => before < mark && ball.scoreAfter.runs >= mark);
}

function factNumbers(ball) {
  return [
    ball.runs,
    ball.batRuns,
    ball.extraRuns,
    ball.over,
    ball.ballInOver,
    ball.innings,
    ball.scoreAfter.runs,
    ball.scoreAfter.wickets,
    ball.scoreAfter.legalBalls,
    Math.floor(ball.scoreAfter.legalBalls / 6),
    ball.scoreAfter.legalBalls % 6,
    10 - ball.scoreAfter.wickets
  ];
}

export async function enrichBall(ball, match) {
  try {
    if (!isBigMoment(ball)) return null;
    const battingTeam = match?.innings ? teamsForMatch(match)[match.innings.battingTeamIndex]?.name : undefined;
    const facts = {
      batter: ball.batter,
      bowler: ball.bowler,
      runsOffBat: ball.batRuns,
      extraType: ball.extraType,
      wicket: ball.wicket,
      over: ball.over,
      ballInOver: ball.ballInOver,
      innings: ball.innings,
      teamScore: `${ball.scoreAfter.runs}/${ball.scoreAfter.wickets}`,
      legalBalls: ball.scoreAfter.legalBalls,
      battingTeam
    };
    const prompt = [
      "Write exactly one line of live cricket commentary, maximum 180 characters.",
      "Use only these facts. Do not invent names, numbers, shots, fielders, or events.",
      "Every number you write must appear in the facts.",
      `Facts: ${JSON.stringify(facts)}`
    ].join("\n");
    const text = await llmComplete(prompt);
    if (!text) return null;
    const line = text.trim().replace(/^["']|["']$/g, "");
    if (!line || line.includes("\n") || line.length > 180) return null;
    if (!validateNumbers(line, factNumbers(ball))) return null;
    const updated = await Ball.findOneAndUpdate(
      { _id: ball._id, commentarySource: "template" },
      { $set: { commentary: line, commentarySource: "llm" } },
      { returnDocument: "after" }
    );
    if (!updated) return null;
    const { publishMessage } = await import("../realtime/hub.js");
    publishMessage(ball.matchId, {
      type: "commentary_update",
      matchId: ball.matchId,
      seq: ball.seq,
      commentary: line,
      commentarySource: "llm"
    });
    return updated;
  } catch {
    return null;
  }
}
