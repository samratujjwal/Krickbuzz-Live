import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../server/src/app.js";
import { connectDb, disconnectDb } from "../server/src/db.js";
import { seedUsers } from "../server/src/seed.js";
import { simulateOneBall } from "../server/src/engine/simulator.js";
import { Ball, Counter, Match, User } from "../server/src/models.js";

const app = createApp();
let fanToken;
let adminToken;

beforeAll(async () => {
  await connectDb(process.env.TEST_MONGODB_URI || "");
  await Promise.all([User.deleteMany({}), Match.deleteMany({}), Ball.deleteMany({}), Counter.deleteMany({})]);
  await seedUsers();
  await simulateOneBall({ batRuns: 4, extraType: "none", extraRuns: 0, wicket: false });
  await simulateOneBall({ batRuns: 1, extraType: "none", extraRuns: 0, wicket: false });
}, 180000);

afterAll(async () => {
  await disconnectDb();
}, 60000);

describe("Day 1 API", () => {
  it("returns the exact health contract", async () => {
    const res = await request(app).get("/api/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok" });
  });

  it("signs up, logs in, and rejects duplicate email", async () => {
    const signup = await request(app).post("/api/auth/signup").send({
      name: "Test Fan",
      email: "test@example.com",
      password: "password123"
    });
    expect(signup.status).toBe(201);
    expect(signup.body.user.role).toBe("fan");
    fanToken = signup.body.token;

    const duplicate = await request(app).post("/api/auth/signup").send({
      name: "Test Fan",
      email: "test@example.com",
      password: "password123"
    });
    expect(duplicate.status).toBe(409);

    const login = await request(app).post("/api/auth/login").send({
      email: "admin@krikbuzz.live",
      password: "admin12345"
    });
    expect(login.status).toBe(200);
    expect(login.body.user.role).toBe("admin");
    adminToken = login.body.token;
  });

  it("serves the demo match and sequenced balls", async () => {
    const matches = await request(app).get("/api/matches");
    expect(matches.status).toBe(200);
    expect(matches.body.matches[0].id).toBe("demo");
    expect(matches.body.matches[0].score.runs).toBe(5);

    const balls = await request(app).get("/api/matches/demo/balls?since=1");
    expect(balls.status).toBe(200);
    expect(balls.body.balls).toHaveLength(1);
    expect(balls.body.balls[0].seq).toBe(2);
    expect(balls.body.balls[0].type).toBe("ball");
  });

  it("enforces admin-only simulate", async () => {
    const forbidden = await request(app)
      .post("/api/matches/demo/simulate")
      .set("Authorization", `Bearer ${fanToken}`)
      .send({});
    expect(forbidden.status).toBe(403);

    const allowed = await request(app)
      .post("/api/matches/demo/simulate")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({});
    expect(allowed.status).toBe(200);
    expect(allowed.body.ball.seq).toBe(3);
  });
});
