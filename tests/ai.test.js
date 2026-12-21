import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../server/src/app.js";
import { connectDb, disconnectDb } from "../server/src/db.js";
import { seedUsers } from "../server/src/seed.js";
import { ensureDemoMatch, simulateOneBall } from "../server/src/engine/simulator.js";
import { Ball, ChatMessage, Counter, Match, Prediction, User } from "../server/src/models.js";

const app = createApp();
let fanToken;
let adminToken;

const outcome = (batRuns, wicket = false) => ({ batRuns, extraType: "none", extraRuns: 0, wicket });

async function login(email, password) {
  const res = await request(app).post("/api/auth/login").send({ email, password });
  expect(res.status).toBe(200);
  return res.body.token;
}

async function simulate(token, action) {
  const req = request(app).post("/api/matches/demo/simulate");
  if (token) req.set("Authorization", `Bearer ${token}`);
  return req.send(action ? { action } : {});
}

beforeAll(async () => {
  delete process.env.GROQ_API_KEY;
  delete process.env.GEMINI_API_KEY;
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
  fanToken = await login("fan@krikbuzz.live", "fan12345");
  adminToken = await login("admin@krikbuzz.live", "admin12345");
}, 180000);

afterAll(async () => {
  await disconnectDb();
}, 60000);

describe("commentary floor", () => {
  it("stores a one-line template commentary on every ball without AI keys", async () => {
    for (const ball of [outcome(4), outcome(0), outcome(6), outcome(0, true), outcome(1)]) {
      const saved = await simulateOneBall(ball);
      expect(saved).toBeTruthy();
      expect(saved.commentary).toBeTruthy();
      expect(saved.commentary).not.toContain("\n");
      expect(saved.commentarySource).toBe("template");
    }
    const balls = await Ball.find({ matchId: "demo" }).sort({ seq: 1 });
    expect(balls).toHaveLength(5);
    for (const ball of balls) {
      expect(ball.commentary.trim().length).toBeGreaterThan(0);
      expect(ball.commentary).not.toContain("\n");
      expect(ball.commentarySource).toBe("template");
    }
    const feed = await request(app).get("/api/matches/demo/balls?since=0");
    expect(feed.status).toBe(200);
    for (const ball of feed.body.balls) {
      expect(ball.commentary).toBeTruthy();
      expect(ball.commentarySource).toBe("template");
    }
  });
});

describe("admin simulate controls", () => {
  it("rejects fan and unauthenticated simulate actions", async () => {
    const fanPause = await simulate(fanToken, "pause");
    expect(fanPause.status).toBe(403);

    const fanBall = await simulate(fanToken, "ball");
    expect(fanBall.status).toBe(403);

    const unauth = await simulate(null, "pause");
    expect(unauth.status).toBe(401);
  });

  it("lets admin pause and resume the simulator", async () => {
    const paused = await simulate(adminToken, "pause");
    expect(paused.status).toBe(200);
    expect(paused.body.paused).toBe(true);

    const resumed = await simulate(adminToken, "resume");
    expect(resumed.status).toBe(200);
    expect(resumed.body.paused).toBe(false);
  });

  it("bowls one ball on admin ball action with increasing seq", async () => {
    const before = await Ball.findOne({ matchId: "demo" }).sort({ seq: -1 });
    const first = await simulate(adminToken, "ball");
    expect(first.status).toBe(200);
    expect(first.body.ball).toBeTruthy();
    expect(first.body.ball.seq).toBeGreaterThan(before.seq);
    expect(first.body.ball.commentary).toBeTruthy();

    const second = await simulate(adminToken, "ball");
    expect(second.status).toBe(200);
    expect(second.body.ball.seq).toBeGreaterThan(first.body.ball.seq);
  });
});

describe("numeric guardrail", () => {
  it("accepts fact numbers and rejects foreign numbers", async () => {
    const { validateNumbers, numbersIn } = await import("../server/src/ai/gateway.js");
    expect(typeof validateNumbers).toBe("function");
    const facts = [29, 1, 2, 3, 20, 14.5];
    expect(validateNumbers("The score is 29 for 1 wicket with 2 sixes and 3 fours.", facts)).toBe(true);
    expect(validateNumbers("Top scorer has 20, run rate 14.5.", facts)).toBe(true);
    expect(validateNumbers("The score is 187 for 1 wicket.", facts)).toBe(false);
    expect(validateNumbers("He has hit 9 sixes.", facts)).toBe(false);
    expect(validateNumbers("No numbers in this answer.", facts)).toBe(true);
    expect(numbersIn("29/1 in 2.0 overs")).toEqual(["29", "1", "2"]);
  });
});
