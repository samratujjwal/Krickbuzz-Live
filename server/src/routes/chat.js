import { Router } from "express";
import { z } from "zod";
import { ChatMessage } from "../models.js";
import { ensureMatch } from "../engine/match-registry.js";
import { requireAuth } from "../middleware/auth.js";
import { moderate } from "../ai/moderation.js";
import { publishMessage } from "../realtime/hub.js";
import { getChatRateLimiter } from "../rate-limit.js";

const chatSchema = z.object({
  text: z.string().trim().min(1).max(280)
});

export function chatMessageView(message) {
  return {
    id: message._id.toString(),
    matchId: message.matchId,
    userId: message.userId.toString(),
    name: message.name,
    text: message.text,
    createdAt: message.createdAt
  };
}

async function findMatch(req, res) {
  const match = await ensureMatch(req.params.id);
  if (!match) {
    res.status(404).json({ error: { code: "MATCH_NOT_FOUND", message: "Match not found" } });
    return null;
  }
  return match;
}

export const chatRouter = Router();

chatRouter.get("/:id/chat", async (req, res, next) => {
  try {
    const match = await findMatch(req, res);
    if (!match) return;
    const limit = Math.min(Math.max(Number(req.query.limit || 50) || 50, 1), 100);
    const messages = await ChatMessage.find({ matchId: match._id })
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit);
    messages.reverse();
    return res.json({ messages: messages.map(chatMessageView) });
  } catch (error) {
    return next(error);
  }
});

chatRouter.post("/:id/chat", requireAuth, async (req, res, next) => {
  try {
    const match = await findMatch(req, res);
    if (!match) return;
    const parsed = chatSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(422).json({
        error: { code: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message || "Invalid message" }
      });
    }
    let limitCheck;
    try {
      limitCheck = await getChatRateLimiter().check(req.user._id.toString());
    } catch {
      limitCheck = { allowed: true, retryAfterSeconds: 0 };
    }
    if (!limitCheck.allowed) {
      res.set("Retry-After", String(limitCheck.retryAfterSeconds));
      return res.status(429).json({
        error: { code: "RATE_LIMITED", message: `Too many messages. Try again in ${limitCheck.retryAfterSeconds} seconds.` }
      });
    }
    const verdict = moderate(parsed.data.text);
    if (!verdict.allowed) {
      return res.status(422).json({
        error: { code: "MODERATION_BLOCKED", message: verdict.reason }
      });
    }
    const saved = await ChatMessage.create({
      matchId: match._id,
      userId: req.user._id,
      name: req.user.name,
      text: parsed.data.text
    });
    const message = chatMessageView(saved);
    publishMessage(match._id, { type: "chat", message });
    return res.status(201).json({ message });
  } catch (error) {
    return next(error);
  }
});
