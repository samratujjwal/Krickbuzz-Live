import { Router } from "express";
import { z } from "zod";
import { Match } from "../models.js";
import { ensureDemoMatch } from "../engine/simulator.js";
import { requireAuth } from "../middleware/auth.js";
import { askMatch } from "../ai/ask.js";

const askSchema = z.object({
  question: z.string().trim().min(3).max(300)
});

export const askRouter = Router();

askRouter.post("/:id/ask", requireAuth, async (req, res, next) => {
  try {
    const parsed = askSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(422).json({
        error: { code: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message || "Invalid question" }
      });
    }
    if (req.params.id === "demo") await ensureDemoMatch();
    const match = await Match.findById(req.params.id);
    if (!match) {
      return res.status(404).json({ error: { code: "MATCH_NOT_FOUND", message: "Match not found" } });
    }
    const result = await askMatch(match, parsed.data.question);
    return res.json(result);
  } catch (error) {
    return next(error);
  }
});
