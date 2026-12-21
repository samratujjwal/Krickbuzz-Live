import dotenv from "dotenv";

dotenv.config();

export const config = {
  port: Number(process.env.PORT || 4000),
  nodeEnv: process.env.NODE_ENV || "development",
  mongoUri: process.env.MONGODB_URI || "",
  jwtSecret: process.env.JWT_SECRET || "dev-only-secret-change-in-production",
  ballIntervalMs: Number(process.env.BALL_INTERVAL_MS || 3000),
  seed: {
    adminEmail: process.env.ADMIN_EMAIL || "admin@krikbuzz.live",
    adminPassword: process.env.ADMIN_PASSWORD || "admin12345",
    fanEmail: process.env.FAN_EMAIL || "fan@krikbuzz.live",
    fanPassword: process.env.FAN_PASSWORD || "fan12345"
  }
};

if (config.nodeEnv === "production" && !process.env.JWT_SECRET) {
  throw new Error("JWT_SECRET is required in production");
}
if (config.nodeEnv === "production" && !config.mongoUri) {
  throw new Error("MONGODB_URI is required in production");
}
