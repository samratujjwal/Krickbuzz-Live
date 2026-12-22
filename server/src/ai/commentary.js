import { Ball } from "../models.js";
import { llmComplete, validateNumbers } from "./gateway.js";
import { teamsForMatch } from "../engine/match-registry.js";
import { TEAM_MILESTONES, validateHindiLine } from "../hindi.js";

export function isBigMoment(ball) {
  if (ball.wicket || ball.batRuns === 4 || ball.batRuns === 6) return true;
  const before = ball.scoreAfter.runs - ball.runs;
  return TEAM_MILESTONES.some((mark) => before < mark && ball.scoreAfter.runs >= mark);
}

function factNumbers(ball) {
  const before = ball.scoreAfter.runs - ball.runs;
  const crossed = TEAM_MILESTONES.filter((mark) => before < mark && ball.scoreAfter.runs >= mark);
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
    10 - ball.scoreAfter.wickets,
    ...crossed
  ];
}

function parseEnrichment(text) {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    const parsed = JSON.parse(cleaned);
    if (parsed && typeof parsed === "object" && typeof parsed.en === "string") {
      return {
        en: parsed.en.trim().replace(/^["']|["']$/g, ""),
        hi: typeof parsed.hi === "string" ? parsed.hi.trim().replace(/^["']|["']$/g, "") : null
      };
    }
  } catch {
  }
  return { en: cleaned.replace(/^["']|["']$/g, ""), hi: null };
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
      "Write live cricket commentary for this ball in English and in Hindi (Devanagari script), exactly one line each, maximum 180 characters per line.",
      "Use only these facts. Do not invent names, numbers, shots, fielders, or events.",
      "Every number you write must appear in the facts. Write numbers as digits exactly as they appear in the facts; do not spell numbers out.",
      "In the Hindi line, keep player and team names exactly as written in the facts, in Latin letters. Write every other word in Devanagari.",
      "Reply with only a JSON object of the form {\"en\": \"...\", \"hi\": \"...\"}.",
      `Facts: ${JSON.stringify(facts)}`
    ].join("\n");
    const text = await llmComplete(prompt);
    if (!text) return null;
    const { en: line, hi: hindiLine } = parseEnrichment(text);
    if (!line || line.includes("\n") || line.length > 180) return null;
    if (!validateNumbers(line, factNumbers(ball))) return null;
    const hindiAccepted = Boolean(
      hindiLine &&
      !hindiLine.includes("\n") &&
      hindiLine.length <= 180 &&
      validateHindiLine(hindiLine, {
        factNumbers: factNumbers(ball),
        factNames: [ball.batter, ball.bowler, battingTeam || ""]
      })
    );
    const update = { commentary: line, commentarySource: "llm" };
    if (hindiAccepted) {
      update.commentaryHi = hindiLine;
      update.commentaryHiSource = "llm";
    }
    const updated = await Ball.findOneAndUpdate(
      { _id: ball._id, commentarySource: "template" },
      { $set: update },
      { returnDocument: "after" }
    );
    if (!updated) return null;
    const { publishMessage } = await import("../realtime/hub.js");
    publishMessage(ball.matchId, {
      type: "commentary_update",
      matchId: ball.matchId,
      seq: ball.seq,
      commentary: line,
      commentarySource: "llm",
      commentaryHi: updated.commentaryHi || null,
      commentaryHiSource: updated.commentaryHiSource || "template"
    });
    return updated;
  } catch {
    return null;
  }
}
