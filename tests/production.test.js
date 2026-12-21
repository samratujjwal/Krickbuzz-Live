import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../server/src/app.js";
import { connectDb, disconnectDb } from "../server/src/db.js";
import { seedUsers } from "../server/src/seed.js";
import { User } from "../server/src/models.js";

const originalNodeEnv = process.env.NODE_ENV;
let app;
let productionApp;

beforeAll(async () => {
  await connectDb(process.env.TEST_MONGODB_URI || "");
  await User.deleteMany({});
  await seedUsers();
  app = createApp();
  process.env.NODE_ENV = "production";
  productionApp = createApp();
}, 180000);

afterAll(async () => {
  if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = originalNodeEnv;
  await disconnectDb();
}, 60000);

describe("Day 5 production behaviour", () => {
  it("sends helmet security headers on health and hides the framework", async () => {
    const res = await request(app).get("/api/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok" });
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-frame-options"] || res.headers["content-security-policy"]).toBeTruthy();
    expect(res.headers["x-powered-by"]).toBeUndefined();
  });

  it("does not send wildcard CORS in production mode", async () => {
    const res = await request(productionApp)
      .get("/api/health")
      .set("Origin", "https://evil.example.com");
    expect(res.status).toBe(200);
    expect(res.headers["access-control-allow-origin"]).not.toBe("*");
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("returns the standard 404 shape for unknown API routes", async () => {
    const res = await request(app).get("/api/no-such-route");
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
    expect(typeof res.body.error.message).toBe("string");
  });

  it("rejects oversized JSON bodies with 413", async () => {
    const res = await request(app)
      .post("/api/auth/login")
      .send({ email: "fan@krikbuzz.live", password: "x".repeat(40000) });
    expect(res.status).toBe(413);
  });

  it("rate limits auth attempts in production: 11th in a minute gets 429", async () => {
    const statuses = [];
    for (let attempt = 0; attempt < 11; attempt += 1) {
      const res = await request(productionApp)
        .post("/api/auth/login")
        .send({ email: "fan@krikbuzz.live", password: "wrong-password" });
      statuses.push(res.status);
      if (attempt === 10) {
        expect(res.body.error.code).toBe("RATE_LIMITED");
        expect(res.headers["retry-after"]).toBe("60");
      }
    }
    expect(statuses.slice(0, 10).every((status) => status === 401)).toBe(true);
    expect(statuses[10]).toBe(429);
  });
});
