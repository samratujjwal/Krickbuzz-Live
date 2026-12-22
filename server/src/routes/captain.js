import { Router } from "express";
import { z } from "zod";
import { ensureMatch } from "../engine/match-registry.js";
import { optionalAuth, requireAuth } from "../middleware/auth.js";
import {
  captainLockState,
  captainStateFor,
  captainView,
  currentCaptain,
  findSquadPlayer,
  saveCaptainPick
} from "../services/captain.js";

const captainSchema = z.object({
  player: z.string().trim().min(1).max(80).optional(),
  playerName: z.string().trim().min(1).max(80).optional()
}).refine((value) => Boolean(value.player || value.playerName), {
  message: "player is required"
});

export const captainRouter = Router();

function matchNotFound(res) {
  return res.status(404).json({ error: { code: "MATCH_NOT_FOUND", message: "Match not found" } });
}

function captainLocked(res, pick) {
  return res.status(423).json({
    error: {
      code: "CAPTAIN_LOCKED",
      message: "Captain picks lock when over 5 of innings 1 starts"
    },
    locked: true,
    captain: captainView(pick)
  });
}

captainRouter.get("/:id/captain", optionalAuth, async (req, res, next) => {
  try {
    const match = await ensureMatch(req.params.id);
    if (!match) return matchNotFound(res);
    const state = await captainStateFor(req.user ? req.user._id : null, match);
    return res.json(state);
  } catch (error) {
    return next(error);
  }
});

captainRouter.post("/:id/captain", requireAuth, async (req, res, next) => {
  try {
    const match = await ensureMatch(req.params.id);
    if (!match) return matchNotFound(res);
    const parsed = captainSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(422).json({
        error: {
          code: "VALIDATION_ERROR",
          message: parsed.error.issues[0]?.message || "player is required"
        }
      });
    }
    const squadPlayer = findSquadPlayer(match, parsed.data.player || parsed.data.playerName);
    if (!squadPlayer) {
      return res.status(422).json({
        error: {
          code: "VALIDATION_ERROR",
          message: "player must be in one of this match's squads"
        }
      });
    }
    if (captainLockState(match).locked) {
      return captainLocked(res, await currentCaptain(req.user._id, match));
    }
    const { pick, created, alreadyScored } = await saveCaptainPick({
      userId: req.user._id,
      match,
      squadPlayer
    });
    if (alreadyScored) return captainLocked(res, pick);
    return res.status(created ? 201 : 200).json({
      captain: captainView(pick),
      locked: false
    });
  } catch (error) {
    return next(error);
  }
});
