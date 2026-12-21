import { Router } from "express";
import { Ball, Match } from "../models.js";
import {
  ensureDemoMatch,
  isSimulatorPaused,
  queueBall,
  setSimulatorPaused
} from "../engine/simulator.js";
import { ballView, matchView } from "../views.js";
import { requireAuth, requireRole } from "../middleware/auth.js";

export const matchesRouter = Router();

matchesRouter.get("/", async (req, res, next) => {
  try {
    const demo = await ensureDemoMatch();
    const matches = await Match.find().sort({ _id: 1 });
    const ordered = [demo, ...matches.filter((match) => match._id !== "demo")];
    res.json({ matches: ordered.map(matchView) });
  } catch (error) {
    next(error);
  }
});

matchesRouter.get("/:id", async (req, res, next) => {
  try {
    if (req.params.id === "demo") await ensureDemoMatch();
    const match = await Match.findById(req.params.id);
    if (!match) return res.status(404).json({ error: { code: "MATCH_NOT_FOUND", message: "Match not found" } });
    return res.json({ match: matchView(match) });
  } catch (error) {
    return next(error);
  }
});

matchesRouter.get("/:id/balls", async (req, res, next) => {
  try {
    if (req.params.id === "demo") await ensureDemoMatch();
    const match = await Match.findById(req.params.id);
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

matchesRouter.post("/:id/simulate", requireAuth, requireRole("admin"), async (req, res, next) => {
  try {
    const action = req.body?.action === undefined ? "ball" : req.body.action;
    if (!["ball", "pause", "resume"].includes(action)) {
      return res.status(422).json({
        error: { code: "VALIDATION_ERROR", message: "Action must be ball, pause, or resume" }
      });
    }
    const match = await Match.findById(req.params.id);
    if (!match) return res.status(404).json({ error: { code: "MATCH_NOT_FOUND", message: "Match not found" } });
    if (action === "pause") setSimulatorPaused(true);
    if (action === "resume") setSimulatorPaused(false);
    if (action === "ball") await queueBall();
    const updated = await Match.findById(req.params.id);
    const latestBall = await Ball.findOne({ matchId: req.params.id }).sort({ seq: -1 });
    return res.json({
      action,
      paused: isSimulatorPaused(),
      match: matchView(updated),
      ball: latestBall ? ballView(latestBall) : null
    });
  } catch (error) {
    return next(error);
  }
});
