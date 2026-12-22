import http from "node:http";
import { createApp } from "./app.js";
import { config } from "./config.js";
import { connectDb, disconnectDb } from "./db.js";
import { seedUsers } from "./seed.js";
import {
  requestSimulatorTick,
  setBallPublisher,
  startSimulator,
  stopSimulator
} from "./engine/simulator.js";
import { initLeaderElection, stopLeaderElection } from "./engine/leader.js";
import { attachHub, publishBall } from "./realtime/hub.js";
import { InningsSummary, MatchResult, Prediction } from "./models.js";
import { closeRedis, initRedis } from "./redis.js";
import { rebuildLeaderboardCacheWhenReady } from "./services/leaderboard-cache.js";

await connectDb();
await Prediction.syncIndexes();
await MatchResult.syncIndexes();
await InningsSummary.syncIndexes();
await seedUsers();
initRedis();
void rebuildLeaderboardCacheWhenReady();
const leaderElection = initLeaderElection({
  onBecomeLeader: () => requestSimulatorTick()
});

const server = http.createServer(createApp());
const wss = attachHub(server);
setBallPublisher(publishBall);

let shuttingDown = false;

async function shutdown(signal, exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received, shutting down`);
  stopSimulator();
  for (const ws of wss.clients) ws.terminate();
  const forced = setTimeout(() => process.exit(1), 10000);
  forced.unref();
  try {
    await stopLeaderElection();
  } catch (error) {
    console.error("Leader election shutdown failed", error);
  }
  server.close(async () => {
    try {
      await closeRedis();
    } catch (error) {
      console.error("Redis disconnect failed", error);
    }
    try {
      await disconnectDb();
    } catch (error) {
      console.error("Database disconnect failed", error);
    }
    clearTimeout(forced);
    process.exit(exitCode);
  });
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("unhandledRejection", (reason) => {
  console.error("Unhandled rejection", reason);
});
process.on("uncaughtException", (error) => {
  console.error("Uncaught exception", error);
  shutdown("uncaughtException", 1);
});

server.listen(config.port, async () => {
  console.log(`Krikbuzz Live running on http://localhost:${config.port}`);
  await leaderElection.start();
  await startSimulator(config.ballIntervalMs);
  if (leaderElection.isLeader()) {
    console.log(
      `Simulator ticking every ${config.ballIntervalMs}ms, ${config.matchCount} match(es) live`
    );
  } else {
    console.log(
      `Simulator follower: waiting for leader lock, ${config.matchCount} match(es) live`
    );
  }
});
