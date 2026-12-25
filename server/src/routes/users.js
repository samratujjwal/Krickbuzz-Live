import { Router } from "express";
import { requireAuth } from "../middleware/auth.js";
import { userStatsFor } from "../services/user-stats.js";

export const usersRouter = Router();

usersRouter.get("/me/stats", requireAuth, async (req, res, next) => {
  try {
    return res.json(await userStatsFor(req.user));
  } catch (error) {
    return next(error);
  }
});
