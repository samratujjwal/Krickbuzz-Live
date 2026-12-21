import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../server/src/app.js";
import { connectDb, disconnectDb } from "../server/src/db.js";
import { seedUsers } from "../server/src/seed.js";
import { ensureDemoMatch, simulateOneBall } from "../server/src/engine/simulator.js";
import { Ball, ChatMessage, Counter, Match, Prediction, User } from "../server/src/models.js";

const app = createApp();
let fanToken;

const outcome = (batRuns, wicket = false) => ({ batRuns, extraType: "none", extraRuns: 0, wicket });

async function ask(question, token = fanToken) {
  const req = request(app).post("/api/matches/demo/ask");
  if (token) req.set("Authorization", `Bearer ${token}`);
  return req.send({ question });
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
  const login = await request(app)
    .post("/api/auth/login")
    .send({ email: "fan@krikbuzz.live", password: "fan12345" });
  expect(login.status).toBe(200);
  fanToken = login.body.token;

  for (const ball of [
    outcome(4), outcome(6), outcome(1), outcome(0, true), outcome(4), outcome(1),
    outcome(6), outcome(0), outcome(2), outcome(1), outcome(4), outcome(0)
  ]) {
    await simulateOneBall(ball);
  }
}, 180000);

afterAll(async () => {
  await disconnectDb();
}, 60000);

describe("ask the match", () => {
  it("rejects unauthenticated and invalid questions", async () => {
    const unauth = await ask("What is the score?", null);
    expect(unauth.status).toBe(401);

    const empty = await ask("");
    expect(empty.status).toBe(422);

    const blank = await ask("   ");
    expect(blank.status).toBe(422);

    const missing = await request(app)
      .post("/api/matches/demo/ask")
      .set("Authorization", `Bearer ${fanToken}`)
      .send({});
    expect(missing.status).toBe(422);
  });

  it("answers the score from stored balls", async () => {
    const res = await ask("What is the score?");
    expect(res.status).toBe(200);
    expect(res.body.grounded).toBe(true);
    expect(res.body.basedOn).toBeTruthy();
    expect(res.body.answer).toContain("29");
    expect(res.body.answer).toMatch(/\b1\b|one wicket/i);
  });

  it("counts sixes and fours from stored balls", async () => {
    const sixes = await ask("How many sixes have been hit?");
    expect(sixes.status).toBe(200);
    expect(sixes.body.grounded).toBe(true);
    expect(sixes.body.basedOn).toBeTruthy();
    expect(sixes.body.answer).toMatch(/\b2\b/);

    const fours = await ask("How many fours have been hit?");
    expect(fours.status).toBe(200);
    expect(fours.body.grounded).toBe(true);
    expect(fours.body.basedOn).toBeTruthy();
    expect(fours.body.answer).toMatch(/\b3\b/);
  });

  it("names the top scorer with the correct runs", async () => {
    const res = await ask("Who is the top scorer?");
    expect(res.status).toBe(200);
    expect(res.body.grounded).toBe(true);
    expect(res.body.basedOn).toBeTruthy();
    expect(res.body.answer).toContain("Aarav Shah");
    expect(res.body.answer).toContain("15");
  });

  it("reports the current run rate", async () => {
    const res = await ask("What is the run rate?");
    expect(res.status).toBe(200);
    expect(res.body.grounded).toBe(true);
    expect(res.body.basedOn).toBeTruthy();
    expect(res.body.answer).toContain("14.5");
  });

  it("refuses questions the match data cannot answer", async () => {
    for (const question of [
      "What is the weather at the stadium?",
      "Who will win this match?",
      "How old is Aarav Shah?"
    ]) {
      const res = await ask(question);
      expect(res.status).toBe(200);
      expect(res.body.grounded).toBe(false);
      expect(typeof res.body.answer).toBe("string");
      expect(res.body.answer.length).toBeGreaterThan(0);
      expect(res.body.answer).not.toMatch(/\b\d+(\.\d+)?\s*(runs|wickets|sixes|fours|years old)\b/i);
    }
  });
});
