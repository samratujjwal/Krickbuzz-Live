import express from "express";
import helmet from "helmet";
import cors from "cors";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { authRouter } from "./routes/auth.js";
import { matchesRouter } from "./routes/matches.js";
import { predictionsRouter } from "./routes/predictions.js";
import { captainRouter } from "./routes/captain.js";
import { chatRouter } from "./routes/chat.js";
import { reactionsRouter } from "./routes/reactions.js";
import { askRouter } from "./routes/ask.js";
import { tournamentRouter } from "./routes/tournament.js";
import { playersRouter } from "./routes/players.js";
import { usersRouter } from "./routes/users.js";
import { getAuthRateLimiter } from "./rate-limit.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const clientDist = path.resolve(here, "../../client/dist");

async function authRateLimit(req, res, next) {
  if (process.env.NODE_ENV !== "production" || req.method !== "POST") return next();
  const key = req.ip || req.socket.remoteAddress || "unknown";
  let limitCheck;
  try {
    limitCheck = await getAuthRateLimiter().check(key);
  } catch {
    return next();
  }
  if (!limitCheck.allowed) {
    res.set("Retry-After", "60");
    return res.status(429).json({ error: { code: "RATE_LIMITED", message: "Too many attempts, try again in a minute" } });
  }
  return next();
}

export function createApp() {
  const app = express();
  const production = process.env.NODE_ENV === "production";
  if (production) app.set("trust proxy", 1);
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        fontSrc: ["'self'"],
        imgSrc: ["'self'", "data:"],
        connectSrc: ["'self'", "ws:", "wss:"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        frameAncestors: ["'none'"],
        upgradeInsecureRequests: null
      }
    }
  }));
  app.use(cors(production ? { origin: false } : undefined));
  app.use(express.json({ limit: "32kb" }));

  app.get("/api/health", (req, res) => {
    res.json({ status: "ok" });
  });
  app.use("/api/auth", authRateLimit, authRouter);
  app.use("/api/matches", chatRouter);
  app.use("/api/matches", reactionsRouter);
  app.use("/api/matches", askRouter);
  app.use("/api/matches", predictionsRouter);
  app.use("/api/matches", captainRouter);
  app.use("/api/matches", matchesRouter);
  app.use("/api/tournament", tournamentRouter);
  app.use("/api/players", playersRouter);
  app.use("/api/users", usersRouter);
  app.use("/api", (req, res) => {
    res.status(404).json({ error: { code: "NOT_FOUND", message: "API route not found" } });
  });

  app.use(express.static(clientDist));
  app.get(/^(?!\/api).*/, (req, res, next) => {
    res.sendFile(path.join(clientDist, "index.html"), (error) => {
      if (error) next();
    });
  });

  app.use((error, req, res, next) => {
    const status = error.status || error.statusCode;
    if (status === 413) {
      return res.status(413).json({ error: { code: "PAYLOAD_TOO_LARGE", message: "Request body too large" } });
    }
    if (status === 400) {
      return res.status(400).json({ error: { code: "BAD_REQUEST", message: "Malformed request body" } });
    }
    console.error(error);
    return res.status(500).json({ error: { code: "INTERNAL_ERROR", message: "Something went wrong" } });
  });

  return app;
}
