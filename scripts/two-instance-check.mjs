import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Redis from "ioredis";
import { MongoMemoryServer } from "mongodb-memory-server";
import WebSocket from "ws";

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const serverEntry = path.join(appRoot, "server", "src", "index.js");
const ballIntervalMs = Number(process.env.BALL_INTERVAL_MS || 1000);
const leaderTtlMs = Number(process.env.LEADER_TTL_MS || 10000);
const leaderHeartbeatMs = Number(process.env.LEADER_HEARTBEAT_MS || 3000);
const adminEmail = "admin@two-instance.local";
const adminPassword = "two-instance-admin-pass";
const children = new Set();
let failures = 0;
let checks = 0;
let redisClient = null;
let spawnedRedis = null;
let redisTempDir = null;
let mongoServer = null;
let wsClient = null;
let cleaningUp = false;

function check(name, ok, detail = "") {
  checks += 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures += 1;
  return ok;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(label, timeoutMs, probe, intervalMs = 100) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() <= deadline) {
    try {
      const value = await probe();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await sleep(intervalMs);
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for ${label}${lastError ? `: ${lastError.message}` : ""}`);
}

async function freePorts(count) {
  const servers = [];
  const ports = [];
  try {
    for (let index = 0; index < count; index += 1) {
      const server = createServer();
      servers.push(server);
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
      });
      ports.push(server.address().port);
    }
    return ports;
  } finally {
    await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))));
  }
}

async function call(base, method, route, { token, body } = {}) {
  const res = await fetch(`${base}${route}`, {
    method,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {})
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10000)
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: res.status, json, text, headers: res.headers };
}

function startChild(label, env) {
  const child = spawn(process.execPath, [serverEntry], {
    cwd: appRoot,
    env,
    stdio: ["ignore", "pipe", "pipe"]
  });
  const state = { label, child, output: "", exit: null, leaderLogAt: null };
  children.add(state);
  const onData = (chunk) => {
    const text = chunk.toString();
    state.output += text;
    if (state.leaderLogAt === null && text.includes("Simulator leader:")) {
      state.leaderLogAt = Date.now();
    }
    for (const line of text.split("\n")) {
      if (line.trim()) console.log(`[${label}] ${line}`);
    }
  };
  child.stdout.on("data", onData);
  child.stderr.on("data", onData);
  child.on("exit", (code, signal) => {
    state.exit = { code, signal };
  });
  return state;
}

function childEnv(port, mongoUri, redisUrl) {
  const env = { ...process.env };
  delete env.MONGODB_URI;
  delete env.REDIS_URL;
  delete env.GROQ_API_KEY;
  delete env.GEMINI_API_KEY;
  return {
    ...env,
    PORT: String(port),
    NODE_ENV: "development",
    MONGODB_URI: mongoUri,
    REDIS_URL: redisUrl,
    MATCH_COUNT: "1",
    TOURNAMENT_ENABLED: "false",
    BALL_INTERVAL_MS: String(ballIntervalMs),
    LEADER_TTL_MS: String(leaderTtlMs),
    LEADER_HEARTBEAT_MS: String(leaderHeartbeatMs),
    JWT_SECRET: "two-instance-check-secret-0123456789abcdef",
    ADMIN_EMAIL: adminEmail,
    ADMIN_PASSWORD: adminPassword,
    FAN_EMAIL: "fan@two-instance.local",
    FAN_PASSWORD: "two-instance-fan-pass",
    GROQ_API_KEY: "",
    GEMINI_API_KEY: "",
    AI_DAILY_CAP: "0"
  };
}

async function waitHealthy(label, base, state) {
  await waitFor(`${label} health`, 90000, async () => {
    if (state.exit) throw new Error(`${label} exited early: ${JSON.stringify(state.exit)}`);
    const res = await call(base, "GET", "/api/health");
    return res.status === 200;
  }, 250);
}

async function waitLog(label, state, pattern, timeoutMs = 30000) {
  return waitFor(`${label} log ${pattern}`, timeoutMs, async () => {
    if (state.exit) throw new Error(`${label} exited early: ${JSON.stringify(state.exit)}`);
    const match = state.output.match(pattern);
    return match || null;
  }, 50);
}

async function pingRedis(url) {
  const probe = new Redis(url, {
    connectTimeout: 1000,
    maxRetriesPerRequest: 1,
    retryStrategy: () => null
  });
  probe.on("error", () => {});
  try {
    const result = await Promise.race([
      probe.ping(),
      sleep(1500).then(() => {
        throw new Error("redis ping timed out");
      })
    ]);
    return result === "PONG";
  } finally {
    probe.disconnect();
  }
}

async function setupRedis() {
  if (process.env.REDIS_URL) {
    const url = new URL(process.env.REDIS_URL);
    const isLocal = ["localhost", "127.0.0.1", "::1"].includes(url.hostname);
    let selectedDb = false;
    if (isLocal && (!url.pathname || url.pathname === "/")) {
      url.pathname = "/15";
      selectedDb = true;
    }
    return {
      url: url.toString(),
      source: `REDIS_URL env, ${url.protocol}//${url.hostname}:${url.port || 6379}${url.pathname}${selectedDb ? " (db 15 selected for isolation)" : ""}`
    };
  }
  const [port] = await freePorts(1);
  redisTempDir = await mkdtemp(path.join(tmpdir(), "krikbuzz-two-instance-redis-"));
  const child = spawn(
    "redis-server",
    [
      "--port", String(port),
      "--bind", "127.0.0.1",
      "--protected-mode", "no",
      "--save", "",
      "--appendonly", "no",
      "--dir", redisTempDir,
      "--daemonize", "no"
    ],
    { stdio: ["ignore", "pipe", "pipe"] }
  );
  spawnedRedis = { child, output: "", exit: null, spawnError: null };
  child.stdout.on("data", (chunk) => {
    spawnedRedis.output += chunk.toString();
  });
  child.stderr.on("data", (chunk) => {
    spawnedRedis.output += chunk.toString();
  });
  child.on("error", (error) => {
    spawnedRedis.spawnError = error;
  });
  child.on("exit", (code, signal) => {
    spawnedRedis.exit = { code, signal };
  });
  const url = `redis://127.0.0.1:${port}/15`;
  try {
    await waitFor("spawned redis-server ping", 10000, async () => {
      if (spawnedRedis.spawnError) throw spawnedRedis.spawnError;
      if (spawnedRedis.exit) {
        throw new Error(`redis-server exited: ${JSON.stringify(spawnedRedis.exit)} ${spawnedRedis.output.trim()}`);
      }
      return pingRedis(url);
    }, 200);
  } catch (error) {
    if (spawnedRedis.spawnError && spawnedRedis.spawnError.code === "ENOENT") return null;
    throw error;
  }
  return { url, source: `spawned local redis-server on 127.0.0.1:${port}, db 15` };
}

async function clearRedisKeys(client) {
  await client.del("krikbuzz:leader", "krikbuzz:paused:demo", "krikbuzz:leaderboard");
  let cursor = "0";
  do {
    const [next, keys] = await client.scan(cursor, "MATCH", "krikbuzz:ratelimit:*", "COUNT", 100);
    cursor = next;
    if (keys.length > 0) await client.del(...keys);
  } while (cursor !== "0");
}

async function stopChild(state, signal = "SIGTERM") {
  if (!state || state.exit) return;
  try {
    state.child.kill(signal);
  } catch {
    return;
  }
  const deadline = Date.now() + 5000;
  while (!state.exit && Date.now() < deadline) await sleep(100);
  if (!state.exit) {
    try {
      state.child.kill("SIGKILL");
    } catch {
    }
    const killDeadline = Date.now() + 3000;
    while (!state.exit && Date.now() < killDeadline) await sleep(100);
  }
}

async function cleanup() {
  if (cleaningUp) return;
  cleaningUp = true;
  if (wsClient) {
    try {
      wsClient.terminate();
    } catch {
    }
    wsClient = null;
  }
  for (const state of [...children]) await stopChild(state);
  children.clear();
  if (redisClient) {
    try {
      redisClient.disconnect();
    } catch {
    }
    redisClient = null;
  }
  if (spawnedRedis && !spawnedRedis.exit && !spawnedRedis.spawnError) {
    try {
      spawnedRedis.child.kill("SIGTERM");
    } catch {
    }
    const deadline = Date.now() + 3000;
    while (!spawnedRedis.exit && Date.now() < deadline) await sleep(100);
    if (!spawnedRedis.exit) {
      try {
        spawnedRedis.child.kill("SIGKILL");
      } catch {
      }
    }
  }
  spawnedRedis = null;
  if (mongoServer) {
    try {
      await mongoServer.stop();
    } catch {
    }
    mongoServer = null;
  }
  if (redisTempDir) {
    await rm(redisTempDir, { recursive: true, force: true }).catch(() => {});
    redisTempDir = null;
  }
}

async function main() {
  const startedAt = Date.now();
  console.log("Two-instance check: two server processes, one shared Redis, one shared MongoDB");
  console.log(`Leader TTL ${leaderTtlMs}ms, heartbeat ${leaderHeartbeatMs}ms, ball interval ${ballIntervalMs}ms`);
  if (!Number.isInteger(ballIntervalMs) || ballIntervalMs <= 0) {
    throw new Error("BALL_INTERVAL_MS must be a positive integer");
  }
  if (leaderHeartbeatMs >= leaderTtlMs) {
    throw new Error("LEADER_HEARTBEAT_MS must be smaller than LEADER_TTL_MS");
  }

  const redis = await setupRedis();
  if (!redis) {
    console.log("UNTESTED two-instance proof — no REDIS_URL set and no redis-server binary on PATH");
    console.log("Set REDIS_URL to a local or Upstash Redis, or install redis-server, then rerun");
    return 2;
  }
  console.log(`Redis: ${redis.source}; clearing krikbuzz keys in that db before boot`);
  await waitFor("redis ping", 15000, async () => pingRedis(redis.url), 250);
  redisClient = new Redis(redis.url, { connectTimeout: 5000, maxRetriesPerRequest: 3 });
  redisClient.on("error", () => {});
  await clearRedisKeys(redisClient);

  let mongoUri = process.env.TWO_INSTANCE_MONGODB_URI || "";
  if (mongoUri) {
    const parsed = new URL(mongoUri);
    console.log(`MongoDB: TWO_INSTANCE_MONGODB_URI env, ${parsed.protocol}//${parsed.hostname}${parsed.port ? `:${parsed.port}` : ""}${parsed.pathname}`);
  } else {
    mongoServer = await MongoMemoryServer.create();
    mongoUri = mongoServer.getUri("krikbuzz-two-instance");
    console.log("MongoDB: local in-memory mongod started by this script, shared by both instances");
  }

  const [portA, portB] = await freePorts(2);
  const baseA = `http://127.0.0.1:${portA}`;
  const baseB = `http://127.0.0.1:${portB}`;
  console.log(`Instance A: ${baseA}, instance B: ${baseB}`);

  const stateA = startChild("A", childEnv(portA, mongoUri, redis.url));
  await waitHealthy("A", baseA, stateA);
  const leaderMatchA = await waitLog("A", stateA, /Simulator leader: (\S+)/);
  const instanceIdA = leaderMatchA[1];
  check("instance A booted as simulator leader", true, `port ${portA}, instance ${instanceIdA}`);

  const stateB = startChild("B", childEnv(portB, mongoUri, redis.url));
  await waitHealthy("B", baseB, stateB);
  await waitLog("B", stateB, /Simulator follower/);
  const lockHolder = await redisClient.get("krikbuzz:leader");
  check(
    "instance B booted as follower, leader lock held by A",
    lockHolder === instanceIdA && !stateB.output.includes("Simulator leader:"),
    `port ${portB}, krikbuzz:leader=${lockHolder}`
  );

  const balls = [];
  let snapshotSeq = null;
  let caughtUp = false;
  wsClient = new WebSocket(`ws://127.0.0.1:${portB}/ws?matchId=demo`);
  wsClient.on("message", (data) => {
    let message = null;
    try {
      message = JSON.parse(data.toString());
    } catch {
      return;
    }
    if (message.type === "snapshot") snapshotSeq = message.seq;
    if (message.type === "caught_up") caughtUp = true;
    if (message.type === "ball" && Number.isFinite(message.seq)) {
      balls.push({ seq: message.seq, at: Date.now() });
    }
  });
  await waitFor("websocket on B caught_up", 15000, async () => caughtUp && snapshotSeq !== null, 50);
  check("websocket client connected to follower B", true, `snapshot seq ${snapshotSeq}`);

  const adminLogin = await call(baseA, "POST", "/api/auth/login", {
    body: { email: adminEmail, password: adminPassword }
  });
  const adminToken = adminLogin.json?.token;
  check("admin login on A", adminLogin.status === 200 && Boolean(adminToken), `status ${adminLogin.status}`);

  let fanout = null;
  for (let attempt = 1; attempt <= 10 && !fanout; attempt += 1) {
    const maxSeqBefore = balls.reduce((max, ball) => Math.max(max, ball.seq), snapshotSeq);
    const sentAt = Date.now();
    const sim = await call(baseA, "POST", "/api/matches/demo/simulate", {
      token: adminToken,
      body: { action: "ball" }
    });
    const seq = sim.json?.ball?.seq;
    if (sim.status !== 200 || !Number.isFinite(seq) || seq <= maxSeqBefore) {
      await sleep(ballIntervalMs + 200);
      continue;
    }
    const arrival = await waitFor(`ball seq ${seq} on B`, 5000, async () =>
      balls.find((ball) => ball.seq === seq) || null, 10).catch(() => null);
    if (!arrival || arrival.at < sentAt) {
      await sleep(ballIntervalMs + 200);
      continue;
    }
    fanout = { seq, latencyMs: arrival.at - sentAt, attempt };
  }
  check(
    "ball published by leader A received by websocket client on follower B within 1s",
    Boolean(fanout) && fanout.latencyMs < 1000,
    fanout
      ? `seq ${fanout.seq}, ${fanout.latencyMs}ms from simulate request on A to receipt on B, attempt ${fanout.attempt}`
      : "no simulate ball observed on B"
  );
  if (fanout) {
    await sleep(700);
    const deliveries = balls.filter((ball) => ball.seq === fanout.seq).length;
    check("fanout ball delivered to B exactly once", deliveries === 1, `seq ${fanout.seq} seen ${deliveries} time(s) on B`);
  }

  const stamp = `${Date.now()}-${Math.floor(Math.random() * 1000000)}`;
  const signup = await call(baseA, "POST", "/api/auth/signup", {
    body: { name: "Two Instance Fan", email: `two-instance-${stamp}@example.com`, password: "two-instance-pass-123" }
  });
  const fanToken = signup.json?.token;
  check("fresh fan signup on A", signup.status === 201 && Boolean(fanToken), `status ${signup.status}`);
  const chatStatuses = [];
  const chatPlan = [baseA, baseA, baseA, baseB, baseB];
  for (let index = 0; index < chatPlan.length; index += 1) {
    const res = await call(chatPlan[index], "POST", "/api/matches/demo/chat", {
      token: fanToken,
      body: { text: `two instance shared limit message ${index + 1} ${stamp}` }
    });
    chatStatuses.push(res.status);
  }
  check(
    "first 5 chat messages allowed split across instances",
    chatStatuses.every((status) => status === 201),
    `3 via A + 2 via B, statuses ${chatStatuses.join(",")}`
  );
  const sixth = await call(baseB, "POST", "/api/matches/demo/chat", {
    token: fanToken,
    body: { text: `two instance shared limit message 6 ${stamp}` }
  });
  check(
    "6th chat message blocked 429 on B, limit shared across instances",
    sixth.status === 429 && Boolean(sixth.headers.get("retry-after")),
    `status ${sixth.status}, Retry-After ${sixth.headers.get("retry-after")}`
  );
  const seventh = await call(baseA, "POST", "/api/matches/demo/chat", {
    token: fanToken,
    body: { text: `two instance shared limit message 7 ${stamp}` }
  });
  check(
    "7th chat message also blocked 429 on A",
    seventh.status === 429,
    `status ${seventh.status}, Retry-After ${seventh.headers.get("retry-after")}`
  );

  const ballsBeforeWait = balls.length;
  await waitFor("a fresh ball on B before killing leader", 15000, async () =>
    balls.length > ballsBeforeWait, 25);
  const lastSeqBeforeKill = balls.reduce((max, ball) => Math.max(max, ball.seq), snapshotSeq);
  const killedAt = Date.now();
  stateA.child.kill("SIGKILL");
  console.log(`Leader A killed with SIGKILL at seq ${lastSeqBeforeKill}, lock must expire by TTL ${leaderTtlMs}ms`);
  let takeover = null;
  const takeoverDeadline = killedAt + leaderTtlMs + leaderHeartbeatMs + 15000;
  while (Date.now() < takeoverDeadline) {
    const holder = await redisClient.get("krikbuzz:leader").catch(() => null);
    if (holder && holder !== instanceIdA) {
      takeover = { holder, at: Date.now() };
      break;
    }
    await sleep(100);
  }
  const takeoverMs = takeover ? takeover.at - killedAt : null;
  check(
    "follower B took over leader lock within TTL + heartbeat",
    Boolean(takeover) && takeoverMs <= leaderTtlMs + leaderHeartbeatMs + 1000,
    takeover
      ? `takeover ${(takeoverMs / 1000).toFixed(2)}s after SIGKILL, bound ${((leaderTtlMs + leaderHeartbeatMs) / 1000).toFixed(1)}s + 1s slack, new holder ${takeover.holder}`
      : "lock never acquired by follower"
  );
  const leaderMatchB = await waitLog("B", stateB, /Simulator leader: (\S+)/, 15000).catch(() => null);
  check(
    "follower B logged itself as simulator leader",
    Boolean(leaderMatchB) && Boolean(takeover) && leaderMatchB[1] === takeover.holder,
    leaderMatchB ? `instance ${leaderMatchB[1]}` : "no leader log line from B"
  );

  const firstAfterKill = await waitFor("first ball from new leader on B", 20000, async () =>
    balls.find((ball) => ball.seq > lastSeqBeforeKill) || null, 25).catch(() => null);
  check(
    "new leader B ticked and published the next ball",
    Boolean(firstAfterKill) && firstAfterKill.seq === lastSeqBeforeKill + 1,
    firstAfterKill
      ? `seq ${firstAfterKill.seq} arrived ${((firstAfterKill.at - killedAt) / 1000).toFixed(2)}s after SIGKILL`
      : "no post-takeover ball observed"
  );
  if (firstAfterKill) {
    await waitFor("two more balls from new leader", 20000, async () =>
      balls.some((ball) => ball.seq >= firstAfterKill.seq + 2), 50).catch(() => null);
  }
  const liveSeqs = balls.filter((ball) => ball.seq > snapshotSeq).map((ball) => ball.seq);
  const contiguous = liveSeqs.every((seq, index) => seq === snapshotSeq + 1 + index);
  check(
    "ball seq contiguous on B across fanout and takeover, no dup or gap",
    contiguous && liveSeqs.length > 0,
    liveSeqs.length > 0
      ? `${liveSeqs.length} balls, seq ${liveSeqs[0]}..${liveSeqs[liveSeqs.length - 1]} after snapshot ${snapshotSeq}`
      : "no live balls collected"
  );

  const totalSeconds = ((Date.now() - startedAt) / 1000).toFixed(1);
  if (failures === 0) {
    console.log(`ALL CHECKS PASSED (${checks}/${checks}) in ${totalSeconds}s`);
    return 0;
  }
  console.log(`${failures} CHECK(S) FAILED (${checks - failures}/${checks} passed) in ${totalSeconds}s`);
  return 1;
}

process.on("SIGINT", async () => {
  await cleanup();
  process.exit(130);
});
process.on("SIGTERM", async () => {
  await cleanup();
  process.exit(143);
});

let exitCode = 1;
try {
  exitCode = await main();
} catch (error) {
  console.log(`FAIL two-instance check crashed — ${error.message}`);
  exitCode = 1;
} finally {
  await cleanup();
}
process.exit(exitCode);
