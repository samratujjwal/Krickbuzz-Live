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

function connect(query) {
  const ws = new WebSocket(`${baseUrl}/ws?${query}`);
  sockets.push(ws);
  const messages = [];
  ws.on("message", (data) => messages.push(JSON.parse(data.toString())));
  const closed = new Promise((resolve) => {
    ws.on("close", (code, reason) => resolve({ code, reason: reason.toString() }));
  });
  return { ws, messages, closed };
}

function waitFor(predicate, description, timeoutMs = 5000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const timer = setInterval(() => {
      if (predicate()) {
        clearInterval(timer);
        resolve();
      } else if (Date.now() - started > timeoutMs) {
        clearInterval(timer);
        reject(new Error(`Timed out waiting for: ${description}`));
      }
    }, 10);
  });
}

function ballSeqs(messages) {
  return messages.filter((message) => message.type === "ball").map((message) => message.seq);
}

const single = { batRuns: 1, extraType: "none", extraRuns: 0, wicket: false };

beforeAll(async () => {
  await connectDb(process.env.TEST_MONGODB_URI || "");
  await Promise.all([User.deleteMany({}), Match.deleteMany({}), Ball.deleteMany({}), Counter.deleteMany({})]);
  await seedUsers();
  server = http.createServer(createApp());
  attachHub(server);
  setBallPublisher(publishBall);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `ws://127.0.0.1:${server.address().port}`;
}, 180000);

afterAll(async () => {
  for (const ws of sockets) ws.terminate();
  await new Promise((resolve) => server.close(resolve));
  await disconnectDb();
}, 60000);

describe("Day 2 realtime edge cases", () => {
  it("closes an unknown matchId with 4404 after a MATCH_NOT_FOUND error", async () => {
    const { messages, closed } = connect("matchId=no-such-match&since=0");
    const { code } = await Promise.race([
      closed,
      new Promise((resolve, reject) => {
        setTimeout(() => reject(new Error("Timed out waiting for close")), 5000);
      })
    ]);
    expect(code).toBe(4404);
    const error = messages.find((message) => message.type === "error");
    expect(error).toBeDefined();
    expect(error.error.code).toBe("MATCH_NOT_FOUND");
    expect(ballSeqs(messages)).toEqual([]);
  });

  it("sends a snapshot first when since is omitted, then live balls", async () => {
    const first = await simulateOneBall(single);
    const second = await simulateOneBall(single);

    const { messages } = connect("matchId=demo");
    await waitFor(
      () => messages.some((message) => message.type === "caught_up"),
      "snapshot client to catch up"
    );
    expect(messages[0].type).toBe("snapshot");
    expect(messages[0].seq).toBe(second.seq);
    expect(messages[0].match.id).toBe("demo");
    expect(messages[0].match.currentSeq).toBe(second.seq);
    expect(ballSeqs(messages)).toEqual([]);
    expect(first.seq).toBeLessThan(second.seq);

    const live = await simulateOneBall(single);
    await waitFor(
      () => ballSeqs(messages).includes(live.seq),
      "live ball after snapshot"
    );
    expect(ballSeqs(messages)).toEqual([live.seq]);
    const snapshotIndex = messages.findIndex((message) => message.type === "snapshot");
    const liveIndex = messages.findIndex((message) => message.type === "ball");
    expect(snapshotIndex).toBeLessThan(liveIndex);
  });

  it("reconnect with since=<last seq> receives only newer balls, strictly increasing, no duplicates", async () => {
    const first = connect("matchId=demo&since=0");
    await waitFor(
      () => first.messages.some((message) => message.type === "caught_up"),
      "initial client to catch up"
    );
    const seen = ballSeqs(first.messages);
    expect(seen.length).toBeGreaterThan(0);
    const lastSeq = seen[seen.length - 1];

    first.ws.close();
    await first.closed;

    const missedA = await simulateOneBall(single);
    const missedB = await simulateOneBall(single);

    const second = connect(`matchId=demo&since=${lastSeq}`);
    await waitFor(
      () => second.messages.some((message) => message.type === "caught_up"),
      "reconnected client to catch up"
    );
    const replayed = ballSeqs(second.messages);
    expect(replayed).toEqual([missedA.seq, missedB.seq]);

    const live = await simulateOneBall(single);
    await waitFor(
      () => ballSeqs(second.messages).includes(live.seq),
      "live ball after reconnect replay"
    );
    const all = ballSeqs(second.messages);
    expect(all).toEqual([missedA.seq, missedB.seq, live.seq]);
    expect(new Set(all).size).toBe(all.length);
    for (let i = 1; i < all.length; i += 1) {
      expect(all[i]).toBeGreaterThan(all[i - 1]);
    }
    expect(all.every((seq) => seq > lastSeq)).toBe(true);
  });
});
