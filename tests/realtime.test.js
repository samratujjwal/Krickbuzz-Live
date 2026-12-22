import http from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { createApp } from "../server/src/app.js";
import { connectDb, disconnectDb } from "../server/src/db.js";
import { seedUsers } from "../server/src/seed.js";
import { setBallPublisher, simulateOneBall } from "../server/src/engine/simulator.js";
import { attachHub, publishBall } from "../server/src/realtime/hub.js";
import { Ball, Counter, Match, User } from "../server/src/models.js";

let server;
let baseUrl;
const sockets = [];

function connect(since) {
  const ws = new WebSocket(`${baseUrl}/ws?matchId=demo&since=${since}`);
  sockets.push(ws);
  const messages = [];
  ws.on("message", (data) => messages.push(JSON.parse(data.toString())));
  return { ws, messages };
}

function waitFor(predicate, timeoutMs = 10000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const timer = setInterval(() => {
      if (predicate()) {
        clearInterval(timer);
        resolve(Date.now() - started);
      } else if (Date.now() - started > timeoutMs) {
        clearInterval(timer);
        reject(new Error(`Timed out after ${timeoutMs}ms waiting for WebSocket messages`));
      }
    }, 10);
  });
}

const ballOutcome = { batRuns: 1, extraType: "none", extraRuns: 0, wicket: false };

beforeAll(async () => {
  await connectDb(process.env.TEST_MONGODB_URI || "");
  await Promise.all([User.deleteMany({}), Match.deleteMany({}), Ball.deleteMany({}), Counter.deleteMany({})]);
  await seedUsers();
  server = http.createServer(createApp());
  attachHub(server);
  setBallPublisher(publishBall);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `ws://127.0.0.1:${server.address().port}`;
  await simulateOneBall(ballOutcome);
  await simulateOneBall(ballOutcome);
  await simulateOneBall(ballOutcome);
}, 180000);

afterAll(async () => {
  for (const ws of sockets) ws.terminate();
  await new Promise((resolve) => server.close(resolve));
  await disconnectDb();
}, 60000);

describe("Day 2 realtime", () => {
  it("replays missed balls in order, then streams live balls", async () => {
    const { messages } = connect(1);
    await waitFor(() => messages.some((message) => message.type === "caught_up"));
    const replayed = messages.filter((message) => message.type === "ball");
    expect(replayed.map((message) => message.seq)).toEqual([2, 3]);

    await simulateOneBall(ballOutcome);
    await waitFor(() => messages.some((message) => message.type === "ball" && message.seq === 4));
    const live = messages.find((message) => message.seq === 4);
    expect(live.match.score.runs).toBe(4);
  });

  it("fans one ball out to 50 clients within one second", async () => {
    const clients = Array.from({ length: 50 }, () => connect(4));
    await waitFor(
      () => clients.every(({ messages }) => messages.some((message) => message.type === "caught_up")),
      30000
    );
    let publishedAt = null;
    let publishedSeq = null;
    const receiptAt = clients.map(() => null);
    clients.forEach(({ ws }, index) => {
      ws.on("message", (data) => {
        const message = JSON.parse(data.toString());
        if (message.type === "ball" && message.seq === publishedSeq && receiptAt[index] === null) {
          receiptAt[index] = Date.now();
        }
      });
    });
    setBallPublisher((ball, match) => {
      publishedSeq = ball.seq;
      publishedAt = Date.now();
      publishBall(ball, match);
    });
    try {
      await simulateOneBall(ballOutcome);
      await waitFor(() => receiptAt.every((value) => value !== null), 15000);
    } finally {
      setBallPublisher(publishBall);
    }
    expect(publishedAt).not.toBeNull();
    expect(Math.max(...receiptAt) - publishedAt).toBeLessThan(1000);
  }, 60000);
});
