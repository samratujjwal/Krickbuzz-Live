import { Router } from "express";
import { z } from "zod";
import { Ball, Prediction } from "../models.js";
import { ensureMatch } from "../engine/match-registry.js";
import { optionalAuth, requireAuth } from "../middleware/auth.js";
import {
  BUCKETS,
  leaderboardData,
  predictionTarget,
  predictionView
} from "../services/predictions.js";
import { captainLockState, captainView, currentCaptain } from "../services/captain.js";

const predictionSchema = z.object({
  innings: z.number().int().min(1).max(2),
  over: z.number().int().min(1).max(20),
  bucket: z.enum(BUCKETS)
});

export const predictionsRouter = Router();

async function loadMatch(id) {
  return ensureMatch(id);
}

function matchNotFound(res) {
  return res.status(404).json({ error: { code: "MATCH_NOT_FOUND", message: "Match not found" } });
}

predictionsRouter.post("/:id/predictions", requireAuth, async (req, res, next) => {
  try {
    const parsed = predictionSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(422).json({
        error: { code: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message || "Invalid prediction" }
      });
    }
    const match = await loadMatch(req.params.id);
    if (!match) return matchNotFound(res);
    const target = predictionTarget(match);
    const overStarted = await Ball.exists({
      matchId: match._id,
      matchNumber: target.matchNumber,
      innings: target.innings,
      over: target.over
    });
    if (
      match.status === "completed" ||
      target.over > 20 ||
      parsed.data.innings !== target.innings ||
      parsed.data.over !== target.over ||
      overStarted
    ) {
      return res.status(423).json({
        error: {
          code: "PREDICTION_LOCKED",
          message: overStarted
            ? `Over ${target.over} has already started`
            : `Predictions are open for innings ${target.innings}, over ${target.over}`
        },
        target
      });
    }
    try {
      const prediction = await Prediction.create({
        userId: req.user._id,
        matchId: match._id,
        matchNumber: target.matchNumber,
        innings: parsed.data.innings,
        over: parsed.data.over,
        bucket: parsed.data.bucket,
        status: "open"
      });
      return res.status(201).json({ prediction: predictionView(prediction) });
    } catch (error) {
      if (error.code === 11000) {
        return res.status(409).json({
          error: { code: "PREDICTION_EXISTS", message: "You have already predicted this over" }
        });
      }
      throw error;
    }
  } catch (error) {
    return next(error);
  }
});

predictionsRouter.get("/:id/predictions/me", requireAuth, async (req, res, next) => {
  try {
    const match = await loadMatch(req.params.id);
    if (!match) return matchNotFound(res);
    const target = predictionTarget(match);
    const currentOver = Math.floor(match.innings.legalBalls / 6) + 1;
    const predictions = await Prediction.find({ userId: req.user._id, matchId: match._id })
      .sort({ createdAt: -1 })
      .limit(20);
    const views = predictions.map(predictionView);
    const currentPrediction = views.find((item) =>
      item.matchNumber === target.matchNumber &&
      item.innings === target.innings &&
      item.over === target.over &&
      item.status !== "scored") || null;
    const activePrediction = match.innings.legalBalls % 6 === 0 ? null : views.find((item) =>
      item.matchNumber === match.matchNumber &&
      item.innings === match.innings.number &&
      item.over === currentOver &&
      item.status !== "scored") || null;
    const lastResult = views.find((item) => item.status === "scored") || null;
    const { me } = await leaderboardData(req.user._id, {
      matchId: match._id,
      matchNumber: match.matchNumber
    });
    const captainPick = await currentCaptain(req.user._id, match);
    return res.json({
      predictions: views,
      currentPrediction,
      activePrediction,
      lastResult,
      target,
      points: req.user.totalPoints || 0,
      rank: me ? me.rank : null,
      me,
      captain: captainView(captainPick),
      captainLocked: captainLockState(match).locked ||
        Boolean(captainPick && captainPick.status === "scored")
    });
  } catch (error) {
    return next(error);
  }
});

predictionsRouter.get("/:id/leaderboard", optionalAuth, async (req, res, next) => {
  try {
    const match = await loadMatch(req.params.id);
    if (!match) return matchNotFound(res);
    const data = await leaderboardData(req.user ? req.user._id : null, {
      matchId: match._id,
      matchNumber: match.matchNumber
    });
    return res.json(data);
  } catch (error) {
    return next(error);
  }
});
