import http from "node:http";
import { createApp } from "./app.js";
import { config } from "./config.js";
import { connectDb } from "./db.js";
import { seedUsers } from "./seed.js";
import { setBallPublisher, startSimulator } from "./engine/simulator.js";
import { attachHub, publishBall } from "./realtime/hub.js";
import { Prediction } from "./models.js";

await connectDb();
await Prediction.syncIndexes();
await seedUsers();

const server = http.createServer(createApp());
attachHub(server);
setBallPublisher(publishBall);
server.listen(config.port, async () => {
  console.log(`Krikbuzz Live running on http://localhost:${config.port}`);
  await startSimulator(config.ballIntervalMs);
  console.log(`Simulator ticking every ${config.ballIntervalMs}ms, demo match is live`);
});
