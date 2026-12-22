import { Router } from "express";
import { Ball, InningsSummary, Match } from "../models.js";
import {
  queueBallForMatch,
  refreshMatchPaused,
  setMatchPaused
} from "../engine/simulator.js";
import { ensureMatch, ensureRegisteredMatches } from "../engine/match-registry.js";
import { ballView, matchView, summaryView } from "../views.js";
import { requireAuth, requireRole } from "../middleware/auth.js";

export const matchesRouter = Router();

matchesRouter.get("/", async (req, res, next) => {
  try {
    const registered = await ensureRegisteredMatches();
    const pausedStates = await Promise.all(
      registered.map((match) => refreshMatchPaused(match._id))
    );
    res.json({
      matches: registered.map((match, index) => ({
        ...matchView(match),
        paused: pausedStates[index]
      }))
    });
  } catch (error) {
    next(error);
  }
});

matchesRouter.get("/:id", async (req, res, next) => {
  try {
    const match = await ensureMatch(req.params.id);
    if (!match) return res.status(404).json({ error: { code: "MATCH_NOT_FOUND", message: "Match not found" } });
    return res.json({ match: matchView(match) });
  } catch (error) {
    return next(error);
  }
});

matchesRouter.get("/:id/balls", async (req, res, next) => {
  try {
    const match = await ensureMatch(req.params.id);
    if (!match) return res.status(404).json({ error: { code: "MATCH_NOT_FOUND", message: "Match not found" } });
    const since = req.query.since === undefined ? null : Number(req.query.since);
    const limit = Math.min(Math.max(Number(req.query.limit || 200), 1), 500);
    let balls;
    if (since === null || Number.isNaN(since)) {
      balls = await Ball.find({ matchId: match._id }).sort({ seq: -1 }).limit(50);
      balls.reverse();
    } else {
      balls = await Ball.find({ matchId: match._id, seq: { $gt: since } }).sort({ seq: 1 }).limit(limit);
    }
    return res.json({ balls: balls.map(ballView), currentSeq: match.currentSeq });
  } catch (error) {
    return next(error);
  }
});

matchesRouter.get("/:id/summary", async (req, res, next) => {
  try {
    const match = await ensureMatch(req.params.id);
    if (!match) return res.status(404).json({ error: { code: "MATCH_NOT_FOUND", message: "Match not found" } });
    const summaries = await InningsSummary.find({
      matchId: match._id,
      matchNumber: match.matchNumber
    }).sort({ innings: 1 }).lean();
    const views = summaries.map(summaryView);
    return res.json({
      matchId: match._id,
      matchNumber: match.matchNumber,
      summary: views.length ? views[views.length - 1] : null,
      summaries: views
    });
  } catch (error) {
    return next(error);
  }
});

matchesRouter.post("/:id/simulate", requireAuth, requireRole("admin"), async (req, res, next) => {
  try {
    const action = req.body?.action === undefined ? "ball" : req.body.action;
    if (!["ball", "pause", "resume"].includes(action)) {
      return res.status(422).json({
        error: { code: "VALIDATION_ERROR", message: "Action must be ball, pause, or resume" }
      });
    }
    const match = await ensureMatch(req.params.id);
    if (!match) return res.status(404).json({ error: { code: "MATCH_NOT_FOUND", message: "Match not found" } });
    if (action === "pause") await setMatchPaused(req.params.id, true);
    if (action === "resume") await setMatchPaused(req.params.id, false);
    if (action === "ball") await queueBallForMatch(req.params.id);
    const updated = await Match.findById(req.params.id);
    const latestBall = await Ball.findOne({ matchId: req.params.id }).sort({ seq: -1 });
    const paused = await refreshMatchPaused(req.params.id);
    return res.json({
      action,
      paused,
      match: matchView(updated),
      ball: latestBall ? ballView(latestBall) : null
    });
  } catch (error) {
    return next(error);
  }
});
