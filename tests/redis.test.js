import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeRedis, getRedis, initRedis, isRedisReady, redisHealth } from "../server/src/redis.js";

class FakeClient extends EventEmitter {
  constructor(options = {}) {
    super();
    this.status = "connecting";
    this.quitCalls = 0;
    this.disconnectCalls = 0;
    this.quitRejects = Boolean(options.quitRejects);
  }

  async quit() {
    this.quitCalls += 1;
    if (this.quitRejects) throw new Error("quit failed");
    return "OK";
  }

  disconnect() {
    this.disconnectCalls += 1;
  }
}

function makeFactory(clientOptions = {}) {
  const calls = [];
  const createClient = (url, options, role) => {
    const client = new FakeClient(clientOptions);
    calls.push({ url, options, role, client });
    return client;
  };
  return { calls, createClient };
}

function emitReady(clients) {
  clients.command.emit("ready");
  clients.pub.emit("ready");
  clients.sub.emit("ready");
}

let warnSpy;

beforeEach(() => {
  warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(async () => {
  await closeRedis();
  vi.restoreAllMocks();
});

describe("redis client disabled", () => {
  it("returns null and reports disabled when no URL is given", async () => {
    expect(initRedis({ url: "" })).toBeNull();
    expect(getRedis()).toBeNull();
    expect(isRedisReady()).toBe(false);
    expect(redisHealth()).toEqual({ status: "disabled", enabled: false, ready: false });
    await expect(closeRedis()).resolves.toBeUndefined();
    await expect(closeRedis()).resolves.toBeUndefined();
    expect(redisHealth()).toEqual({ status: "disabled", enabled: false, ready: false });
  });
});

describe("redis client with a fake factory", () => {
  it("creates three distinct clients for command, pub and sub", () => {
    const { calls, createClient } = makeFactory();
    const clients = initRedis({ url: "redis://fake:6379", createClient });
    expect(calls.map((call) => call.role)).toEqual(["command", "pub", "sub"]);
    expect(calls.every((call) => call.url === "redis://fake:6379")).toBe(true);
    expect(calls.every((call) => call.options.connectionName.includes(call.role))).toBe(true);
    expect(new Set([clients.command, clients.pub, clients.sub]).size).toBe(3);
    expect(getRedis()).toBe(clients);
  });

  it("returns the existing clients on a second init without recreating them", () => {
    const { calls, createClient } = makeFactory();
    const first = initRedis({ url: "redis://fake:6379", createClient });
    const second = initRedis({ url: "redis://fake:6379", createClient });
    expect(second).toBe(first);
    expect(calls).toHaveLength(3);
  });

  it("reports connecting until all three clients are ready", () => {
    const { createClient } = makeFactory();
    const clients = initRedis({ url: "redis://fake:6379", createClient });
    expect(redisHealth()).toEqual({ status: "connecting", enabled: true, ready: false });
    clients.command.emit("ready");
    clients.pub.emit("ready");
    expect(redisHealth().status).toBe("connecting");
    expect(isRedisReady()).toBe(false);
    clients.sub.emit("ready");
    expect(redisHealth()).toEqual({ status: "ready", enabled: true, ready: true });
    expect(isRedisReady()).toBe(true);
  });

  it("reports error on a client error and recovers when it is ready again", () => {
    const { createClient } = makeFactory();
    const clients = initRedis({ url: "redis://fake:6379", createClient });
    emitReady(clients);
    expect(isRedisReady()).toBe(true);
    clients.pub.emit("error", new Error("connection lost"));
    expect(redisHealth()).toEqual({ status: "error", enabled: true, ready: false });
    expect(isRedisReady()).toBe(false);
    clients.pub.emit("ready");
    expect(redisHealth()).toEqual({ status: "ready", enabled: true, ready: true });
    expect(isRedisReady()).toBe(true);
  });

  it("logs a redis error once until recovery", () => {
    const { createClient } = makeFactory();
    const clients = initRedis({ url: "redis://fake:6379", createClient });
    emitReady(clients);
    clients.pub.emit("error", new Error("connection lost"));
    clients.sub.emit("error", new Error("connection lost"));
    expect(warnSpy).toHaveBeenCalledTimes(1);
    clients.pub.emit("ready");
    clients.sub.emit("ready");
    expect(isRedisReady()).toBe(true);
    clients.command.emit("error", new Error("connection lost again"));
    expect(warnSpy).toHaveBeenCalledTimes(2);
  });

  it("passes a retry strategy that grows and caps at 5000ms", () => {
    const { calls, createClient } = makeFactory();
    initRedis({ url: "redis://fake:6379", createClient });
    const retryStrategy = calls[0].options.retryStrategy;
    expect(typeof retryStrategy).toBe("function");
    const delays = Array.from({ length: 20 }, (_, index) => retryStrategy(index + 1));
    expect(delays[1]).toBeGreaterThan(delays[0]);
    expect(delays.every((delay) => delay <= 5000)).toBe(true);
    expect(delays.every((delay, index) => index === 0 || delay >= delays[index - 1])).toBe(true);
    expect(delays[delays.length - 1]).toBe(5000);
  });

  it("returns null and reports error instead of throwing when the factory throws", async () => {
    const createClient = () => {
      throw new Error("cannot create client");
    };
    expect(initRedis({ url: "redis://fake:6379", createClient })).toBeNull();
    expect(getRedis()).toBeNull();
    expect(redisHealth()).toEqual({ status: "error", enabled: true, ready: false });
    expect(isRedisReady()).toBe(false);
    await expect(closeRedis()).resolves.toBeUndefined();
    expect(redisHealth()).toEqual({ status: "disabled", enabled: false, ready: false });
  });

  it("disconnects already-created clients when a later factory call throws", () => {
    const created = [];
    const createClient = (url, options, role) => {
      if (role === "pub") throw new Error("cannot create pub");
      const client = new FakeClient();
      created.push(client);
      return client;
    };
    expect(initRedis({ url: "redis://fake:6379", createClient })).toBeNull();
    expect(created).toHaveLength(1);
    expect(created[0].disconnectCalls).toBe(1);
    expect(redisHealth().status).toBe("error");
  });
});

describe("redis client close", () => {
  it("quits every client, is idempotent, and ignores stale events after close", async () => {
    const { calls, createClient } = makeFactory();
    const clients = initRedis({ url: "redis://fake:6379", createClient });
    emitReady(clients);
    await closeRedis();
    expect(calls.every((call) => call.client.quitCalls === 1)).toBe(true);
    expect(calls.every((call) => call.client.disconnectCalls === 0)).toBe(true);
    expect(getRedis()).toBeNull();
    expect(redisHealth()).toEqual({ status: "disabled", enabled: false, ready: false });
    await closeRedis();
    expect(calls.every((call) => call.client.quitCalls === 1)).toBe(true);
    clients.command.emit("ready");
    clients.pub.emit("error", new Error("late error"));
    expect(redisHealth()).toEqual({ status: "disabled", enabled: false, ready: false });
  });

  it("falls back to disconnect when quit rejects", async () => {
    const { calls, createClient } = makeFactory({ quitRejects: true });
    initRedis({ url: "redis://fake:6379", createClient });
    await closeRedis();
    expect(calls.every((call) => call.client.quitCalls === 1)).toBe(true);
    expect(calls.every((call) => call.client.disconnectCalls === 1)).toBe(true);
    expect(redisHealth().status).toBe("disabled");
  });

  it("can re-init after close", async () => {
    const first = makeFactory();
    initRedis({ url: "redis://fake:6379", createClient: first.createClient });
    await closeRedis();
    const second = makeFactory();
    const clients = initRedis({ url: "redis://fake:6379", createClient: second.createClient });
    expect(clients).not.toBeNull();
    expect(second.calls).toHaveLength(3);
    expect(redisHealth().status).toBe("connecting");
    emitReady(clients);
    expect(isRedisReady()).toBe(true);
  });
});

describe.skipIf(!process.env.REDIS_URL)("redis integration", () => {
  it("connects to a real redis and answers ping", async () => {
    const clients = initRedis({ url: process.env.REDIS_URL });
    expect(clients).not.toBeNull();
    const deadline = Date.now() + 10000;
    while (!isRedisReady() && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(redisHealth()).toEqual({ status: "ready", enabled: true, ready: true });
    await expect(clients.command.ping()).resolves.toBe("PONG");
    await closeRedis();
    expect(redisHealth()).toEqual({ status: "disabled", enabled: false, ready: false });
  });
});
