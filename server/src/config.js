import { randomBytes } from "node:crypto";
import { hostname } from "node:os";
import dotenv from "dotenv";

dotenv.config();

function parseRedisUrl(raw) {
  const value = (raw || "").trim();
  if (!value) return "";
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error("REDIS_URL must be a valid redis:// or rediss:// URL");
  }
  if ((parsed.protocol !== "redis:" && parsed.protocol !== "rediss:") || !parsed.hostname) {
    throw new Error("REDIS_URL must be a valid redis:// or rediss:// URL");
  }
  return value;
}

function parseMatchCount(raw) {
  const value = (raw || "").trim();
  if (!value) return 1;
  const count = Number(value);
  if (!Number.isInteger(count) || count < 1 || count > 10) {
    throw new Error(`MATCH_COUNT must be a positive integer between 1 and 10, got "${raw}"`);
  }
  return count;
}

function parseTournamentEnabled(raw) {
  const value = (raw || "").trim().toLowerCase();
  if (!value || value === "false" || value === "0") return false;
  if (value === "true" || value === "1") return true;
  throw new Error(`TOURNAMENT_ENABLED must be true, false, 1 or 0, got "${raw}"`);
}

function parsePositiveMs(raw, name, fallback) {
  const value = (raw || "").trim();
  if (!value) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive integer number of milliseconds, got "${raw}"`);
  }
  return parsed;
}

export const config = {
  port: Number(process.env.PORT || 4000),
  nodeEnv: process.env.NODE_ENV || "development",
  mongoUri: process.env.MONGODB_URI || "",
  redisUrl: parseRedisUrl(process.env.REDIS_URL),
  matchCount: parseMatchCount(process.env.MATCH_COUNT),
  tournamentEnabled: parseTournamentEnabled(process.env.TOURNAMENT_ENABLED),
  instanceId: `${hostname()}-${randomBytes(6).toString("hex")}`,
  leaderTtlMs: parsePositiveMs(process.env.LEADER_TTL_MS, "LEADER_TTL_MS", 10000),
  leaderHeartbeatMs: parsePositiveMs(process.env.LEADER_HEARTBEAT_MS, "LEADER_HEARTBEAT_MS", 3000),
  jwtSecret: process.env.JWT_SECRET || "dev-only-secret-change-in-production",
  ballIntervalMs: Number(process.env.BALL_INTERVAL_MS || 3000),
  ai: {
    groqKey: process.env.GROQ_API_KEY || "",
    groqModel: process.env.GROQ_MODEL || "llama-3.1-8b-instant",
    geminiKey: process.env.GEMINI_API_KEY || "",
    geminiModel: process.env.GEMINI_MODEL || "gemini-2.0-flash",
    dailyCap: Number(process.env.AI_DAILY_CAP || 300)
  },
  seed: {
    adminEmail: process.env.ADMIN_EMAIL || "admin@krikbuzz.live",
    adminPassword: process.env.ADMIN_PASSWORD || "admin12345",
    fanEmail: process.env.FAN_EMAIL || "fan@krikbuzz.live",
    fanPassword: process.env.FAN_PASSWORD || "fan12345"
  }
};

if (config.leaderHeartbeatMs >= config.leaderTtlMs) {
  throw new Error("LEADER_HEARTBEAT_MS must be smaller than LEADER_TTL_MS");
}

if (config.nodeEnv === "production" && !process.env.JWT_SECRET) {
  throw new Error("JWT_SECRET is required in production");
}
if (config.nodeEnv === "production" && !config.mongoUri) {
  throw new Error("MONGODB_URI is required in production");
}

if (config.nodeEnv === "production") {
  if (config.jwtSecret.length < 32) console.warn("WARNING: JWT_SECRET is shorter than 32 characters");
  if (!process.env.ADMIN_PASSWORD) console.warn("WARNING: ADMIN_PASSWORD not set, seeded admin uses the documented default password");
  if (!process.env.FAN_PASSWORD) console.warn("WARNING: FAN_PASSWORD not set, seeded fan uses the documented default password");
}
