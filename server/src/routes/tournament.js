import { Router } from "express";
import { config } from "../config.js";
import { MatchResult } from "../models.js";
import { computePointsTable } from "../services/points-table.js";

export const tournamentRouter = Router();

export function clampResultsLimit(raw) {
  const parsed = Number(raw);
  if (raw === undefined || raw === "" || Number.isNaN(parsed)) return 20;
  return Math.min(Math.max(Math.floor(parsed), 1), 100);
}

tournamentRouter.get("/table", async (req, res, next) => {
  try {
    const results = await MatchResult.find({})
      .select("teamCodes innings winnerCode tied")
      .lean();
    return res.json({
      table: computePointsTable(results),
      tournamentEnabled: config.tournamentEnabled
    });
  } catch (error) {
    return next(error);
  }
});

tournamentRouter.get("/results", async (req, res, next) => {
  try {
    const results = await MatchResult.find({})
      .sort({ completedAt: -1, _id: -1 })
      .limit(clampResultsLimit(req.query.limit))
      .lean();
    return res.json({
      results,
      tournamentEnabled: config.tournamentEnabled
    });
  } catch (error) {
    return next(error);
  }
});
