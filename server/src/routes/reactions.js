import { Router } from "express";
import { z } from "zod";
import { ensureMatch } from "../engine/match-registry.js";
import { requireAuth } from "../middleware/auth.js";
import { getReactionRateLimiter } from "../rate-limit.js";
import {
  REACTION_KINDS,
  getReactionsService,
  reactionScope,
  reactionTotal
} from "../services/reactions.js";

const reactionSchema = z.object({
  kind: z.enum(REACTION_KINDS)
});

export const reactionsRouter = Router();

async function findMatch(req, res) {
  const match = await ensureMatch(req.params.id);
  if (!match) {
    res.status(404).json({ error: { code: "MATCH_NOT_FOUND", message: "Match not found" } });
    return null;
  }
  return match;
}

function reactionView(scope, counts, kind) {
  const view = {
    matchId: scope.matchId,
    matchNumber: scope.matchNumber,
    innings: scope.innings,
    over: scope.over,
    counts,
    total: reactionTotal(counts)
  };
  if (kind) view.kind = kind;
  return view;
}

reactionsRouter.get("/:id/reactions", async (req, res, next) => {
  try {
    const match = await findMatch(req, res);
    if (!match) return;
    const scope = reactionScope(match);
    const counts = await getReactionsService().counts(scope);
    return res.json(reactionView(scope, counts));
  } catch (error) {
    return next(error);
  }
});

reactionsRouter.post("/:id/reactions", requireAuth, async (req, res, next) => {
  try {
    const match = await findMatch(req, res);
    if (!match) return;
    const parsed = reactionSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(422).json({
        error: {
          code: "VALIDATION_ERROR",
          message: `kind must be one of: ${REACTION_KINDS.join(", ")}`
        }
      });
    }
    let limitCheck;
    try {
      limitCheck = await getReactionRateLimiter().check(req.user._id.toString());
    } catch {
      limitCheck = { allowed: true, retryAfterSeconds: 0 };
    }
    if (!limitCheck.allowed) {
      res.set("Retry-After", String(limitCheck.retryAfterSeconds));
      return res.status(429).json({
        error: {
          code: "RATE_LIMITED",
          message: `Too many reactions. Try again in ${limitCheck.retryAfterSeconds} seconds.`
        }
      });
    }
    const scope = reactionScope(match);
    const counts = await getReactionsService().increment(scope, parsed.data.kind);
    return res.json(reactionView(scope, counts, parsed.data.kind));
  } catch (error) {
    return next(error);
  }
});
