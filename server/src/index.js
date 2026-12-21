import http from "node:http";
import { createApp } from "./app.js";
import { config } from "./config.js";
import { connectDb } from "./db.js";
import { seedUsers } from "./seed.js";
import { startSimulator } from "./engine/simulator.js";

await connectDb();
await seedUsers();

const server = http.createServer(createApp());
server.listen(config.port, async () => {
  console.log(`Krikbuzz Live running on http://localhost:${config.port}`);
  await startSimulator(config.ballIntervalMs);
  console.log(`Simulator ticking every ${config.ballIntervalMs}ms, demo match is live`);
});
