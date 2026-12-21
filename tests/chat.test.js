import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../server/src/app.js";
import { connectDb, disconnectDb } from "../server/src/db.js";
import { seedUsers } from "../server/src/seed.js";
import { ensureDemoMatch } from "../server/src/engine/simulator.js";
import { Ball, ChatMessage, Counter, Match, Prediction, User } from "../server/src/models.js";

const app = createApp();
let chatUser;
let abusiveUser;
let rateUser;

async function signup(name, email) {
  const res = await request(app).post("/api/auth/signup").send({ name, email, password: "password123" });
  expect(res.status).toBe(201);
  return { token: res.body.token, user: res.body.user };
}

async function postChat(token, text) {
  return request(app)
    .post("/api/matches/demo/chat")
    .set("Authorization", `Bearer ${token}`)
    .send({ text });
}

async function history() {
  const res = await request(app).get("/api/matches/demo/chat");
  expect(res.status).toBe(200);
  return res.body.messages;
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
  chatUser = await signup("Chat Fan", "chat@example.com");
  abusiveUser = await signup("Abusive Fan", "abusive@example.com");
  rateUser = await signup("Rate Fan", "rate@example.com");
}, 180000);

afterAll(async () => {
  await disconnectDb();
}, 60000);

describe("fan chat", () => {
  it("lets guests read chat history", async () => {
    const messages = await history();
    expect(Array.isArray(messages)).toBe(true);
    expect(messages).toHaveLength(0);
  });

  it("rejects unauthenticated posting", async () => {
    const res = await request(app).post("/api/matches/demo/chat").send({ text: "hello" });
    expect(res.status).toBe(401);
  });

  it("posts a message and returns it in ascending history", async () => {
    const first = await postChat(chatUser.token, "What a shot that was");
    expect(first.status).toBe(201);
    const second = await postChat(chatUser.token, "Meteors are flying tonight");
    expect(second.status).toBe(201);

    const messages = await history();
    expect(messages.map((message) => message.text)).toEqual([
      "What a shot that was",
      "Meteors are flying tonight"
    ]);
    expect(messages[0].name).toBe("Chat Fan");
  });

  it("blocks abusive text with 422 and does not store it", async () => {
    const abusiveText = "you are a fucking idiot";
    const res = await postChat(abusiveUser.token, abusiveText);
    expect(res.status).toBe(422);

    const messages = await history();
    expect(messages.some((message) => message.text === abusiveText)).toBe(false);
    expect(await ChatMessage.countDocuments({ text: abusiveText })).toBe(0);
  });

  it("rate limits the sixth message within ten seconds with 429", async () => {
    for (let i = 1; i <= 5; i += 1) {
      const res = await postChat(rateUser.token, `rate message ${i}`);
      expect(res.status).toBe(201);
    }
    const sixth = await postChat(rateUser.token, "rate message 6");
    expect(sixth.status).toBe(429);
  });
});
