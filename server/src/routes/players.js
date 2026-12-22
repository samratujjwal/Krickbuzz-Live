import { Router } from "express";
import {
  ensurePlayerStats,
  findKnownPlayer,
  rankTopScorers,
  rankTopWicketTakers
} from "../services/player-stats.js";

export const playersRouter = Router();

export function clampPlayersLimit(raw) {
  const parsed = Number(raw);
  if (raw === undefined || raw === "" || Number.isNaN(parsed)) return 10;
  return Math.min(Math.max(Math.floor(parsed), 1), 50);
}

export function isValidPlayerNameInput(name) {
  return typeof name === "string" && /^[A-Za-z][A-Za-z .'-]*$/.test(name.trim());
}

playersRouter.get("/", async (req, res, next) => {
  try {
    const limit = clampPlayersLimit(req.query.limit);
    const stats = await ensurePlayerStats();
    return res.json({
      topScorers: rankTopScorers(stats, limit),
      topWicketTakers: rankTopWicketTakers(stats, limit),
      limit
    });
  } catch (error) {
    return next(error);
  }
});

playersRouter.get("/:name", async (req, res, next) => {
  try {
    const rawName = req.params.name || "";
    if (!isValidPlayerNameInput(rawName)) {
      return res.status(422).json({
        error: { code: "VALIDATION_ERROR", message: "Player name contains invalid characters" }
      });
    }
    const known = findKnownPlayer(rawName);
    if (!known) {
      return res.status(404).json({
        error: { code: "PLAYER_NOT_FOUND", message: "Player not found" }
      });
    }
    const stats = await ensurePlayerStats();
    const player = stats.find((entry) => entry.name === known.name) || null;
    if (!player) {
      return res.status(404).json({
        error: { code: "PLAYER_NOT_FOUND", message: "Player not found" }
      });
    }
    return res.json({ player });
  } catch (error) {
    return next(error);
  }
});
