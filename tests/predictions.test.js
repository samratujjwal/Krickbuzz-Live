import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../server/src/app.js";
import { connectDb, disconnectDb } from "../server/src/db.js";
import { seedUsers } from "../server/src/seed.js";
import { ensureDemoMatch, simulateOneBall } from "../server/src/engine/simulator.js";
import { Ball, ChatMessage, Counter, Match, Prediction, User } from "../server/src/models.js";

const app = createApp();
const single = { batRuns: 1, extraType: "none", extraRuns: 0, wicket: false };
let exactUser;
let adjacentUser;
let farUser;

async function signup(name, email) {
  const res = await request(app).post("/api/auth/signup").send({ name, email, password: "password123" });
  expect(res.status).toBe(201);
  return { token: res.body.token, user: res.body.user };
}

async function matchState() {
  const res = await request(app).get("/api/matches/demo");
  expect(res.status).toBe(200);
  return res.body.match;
}

function targetOver(match) {
  const legalBalls = match.score.legalBalls;
  return legalBalls % 6 === 0 ? legalBalls / 6 + 1 : Math.floor(legalBalls / 6) + 2;
}

async function predict(token, innings, over, bucket) {
  return request(app)
    .post("/api/matches/demo/predictions")
    .set("Authorization", `Bearer ${token}`)
    .send({ innings, over, bucket });
}

async function bowlSingles(count) {
  for (let i = 0; i < count; i += 1) await simulateOneBall(single);
}

beforeAll(async () => {
  await connectDb(process.env.TEST_MONGODB_URI || "");
  await Promise.all([
    User.deleteMany({}),
    Match.deleteMany({}),
    Ball.deleteMany({}),
    Counter.deleteMany({}),
    Prediction.deleteMany({}),
    ChatMessage.deleteMany({})
  ]);
  await seedUsers();
  await ensureDemoMatch();
  exactUser = await signup("Exact Fan", "exact@example.com");
  adjacentUser = await signup("Adjacent Fan", "adjacent@example.com");
  farUser = await signup("Far Fan", "far@example.com");
}, 180000);

afterAll(async () => {
  await disconnectDb();
}, 60000);

describe("predictions and leaderboard", () => {
  it("rejects unauthenticated and invalid bucket predictions", async () => {
    const match = await matchState();
    const over = targetOver(match);
    const unauth = await request(app)
      .post("/api/matches/demo/predictions")
      .send({ innings: match.innings, over, bucket: "6-10" });
    expect(unauth.status).toBe(401);

    const invalid = await predict(exactUser.token, match.innings, over, "7-9");
    expect(invalid.status).toBe(422);
  });

  it("accepts one prediction per fan per over and rejects duplicates and wrong overs", async () => {
    const match = await matchState();
    expect(match.score.legalBalls).toBe(0);
    const over = targetOver(match);

    const exact = await predict(exactUser.token, match.innings, over, "0-5");
    expect(exact.status).toBe(201);
    const created = exact.body.prediction || exact.body;
    expect(created.bucket).toBe("0-5");
    expect(created.over).toBe(over);

    const duplicate = await predict(exactUser.token, match.innings, over, "6-10");
    expect(duplicate.status).toBe(409);

    const wrongOver = await predict(adjacentUser.token, match.innings, over + 2, "6-10");
    expect(wrongOver.status).toBe(423);

    const adjacent = await predict(adjacentUser.token, match.innings, over, "6-10");
    expect(adjacent.status).toBe(201);

    const far = await predict(farUser.token, match.innings, over, "11+");
    expect(far.status).toBe(201);
  });

  it("scores exact bucket 10, adjacent 3, far 0 at over end and updates totalPoints", async () => {
    await bowlSingles(4);
    await simulateOneBall({ batRuns: 0, extraType: "none", extraRuns: 0, wicket: false });
    await simulateOneBall({ batRuns: 0, extraType: "none", extraRuns: 0, wicket: false });
    const match = await matchState();
    expect(match.score.legalBalls).toBe(6);
    expect(match.score.runs).toBe(4);

    const board = await request(app)
      .get("/api/matches/demo/leaderboard")
      .set("Authorization", `Bearer ${exactUser.token}`);
    expect(board.status).toBe(200);
    const rows = board.body.leaderboard;
    expect(Array.isArray(rows)).toBe(true);
    const byName = Object.fromEntries(rows.map((row) => [row.name, row]));
    expect(byName["Exact Fan"].points).toBe(10);
    expect(byName["Adjacent Fan"].points).toBe(3);
    expect(byName["Far Fan"].points).toBe(0);
    expect(rows[0].name).toBe("Exact Fan");
    expect(rows[0].rank).toBe(1);
    expect(rows[1].name).toBe("Adjacent Fan");
    expect(rows[0]).toHaveProperty("movement");
    expect(rows[0]).toHaveProperty("userId");
    expect(board.body.me).toBeTruthy();
    expect(board.body.me.points).toBe(10);
    expect(board.body.me.rank).toBe(1);

    const me = await request(app)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${exactUser.token}`);
    expect(me.status).toBe(200);
    expect(me.body.user.totalPoints).toBe(10);
  });

  it("locks the current over once it has started", async () => {
    await bowlSingles(1);
    const match = await matchState();
    expect(match.score.legalBalls).toBe(7);
    const currentOver = Math.floor(match.score.legalBalls / 6) + 1;
    const locked = await predict(exactUser.token, match.innings, currentOver, "6-10");
    expect(locked.status).toBe(423);
  });

  it("does not double-score when later overs complete", async () => {
    await bowlSingles(5);
    const match = await matchState();
    expect(match.score.legalBalls).toBe(12);

    const board = await request(app).get("/api/matches/demo/leaderboard");
    expect(board.status).toBe(200);
    const byName = Object.fromEntries(board.body.leaderboard.map((row) => [row.name, row]));
    expect(byName["Exact Fan"].points).toBe(10);
    expect(byName["Adjacent Fan"].points).toBe(3);
  });
});
