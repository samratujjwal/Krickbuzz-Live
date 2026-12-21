import http from "node:http";
import { createApp } from "./app.js";
import { config } from "./config.js";
import { connectDb, disconnectDb } from "./db.js";
import { seedUsers } from "./seed.js";
import { setBallPublisher, startSimulator, stopSimulator } from "./engine/simulator.js";
import { attachHub, publishBall } from "./realtime/hub.js";
import { Prediction } from "./models.js";

await connectDb();
await Prediction.syncIndexes();
await seedUsers();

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
  server.close(async () => {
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
  await startSimulator(config.ballIntervalMs);
  console.log(`Simulator ticking every ${config.ballIntervalMs}ms, demo match is live`);
});
