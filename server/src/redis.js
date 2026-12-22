import Redis from "ioredis";
import { config } from "./config.js";

const roles = ["command", "pub", "sub"];

let clients = null;
let enabled = false;
let closing = false;
let errorLogged = false;
let readyLogged = false;
let statuses = { command: "disabled", pub: "disabled", sub: "disabled" };
let generation = 0;

function retryStrategy(times) {
  return Math.min(200 * 2 ** Math.min(times - 1, 5), 5000);
}

function clientOptions(role) {
  return {
    connectionName: `krikbuzz-${role}-${config.instanceId}`,
    connectTimeout: 5000,
    enableOfflineQueue: false,
    retryStrategy
  };
}

function logErrorOnce(error) {
  if (errorLogged || closing) return;
  errorLogged = true;
  readyLogged = false;
  const message = error && error.message ? error.message : String(error);
  console.warn(`Redis unavailable, continuing without it: ${message}`);
}

function currentStatus() {
  if (!enabled) return "disabled";
  const values = roles.map((role) => statuses[role]);
  if (values.every((value) => value === "ready")) return "ready";
  if (values.some((value) => value === "error")) return "error";
  return "connecting";
}

function noteReady() {
  if (currentStatus() !== "ready") return;
  errorLogged = false;
  if (!readyLogged) {
    readyLogged = true;
    console.log("Redis connected");
  }
}

function watchClient(role, client, gen) {
  if (client && client.status === "ready") statuses[role] = "ready";
  else if (client && (client.status === "end" || client.status === "close")) statuses[role] = "error";
  else statuses[role] = "connecting";
  if (!client || typeof client.on !== "function") return;
  client.on("ready", () => {
    if (gen !== generation) return;
    statuses[role] = "ready";
    noteReady();
  });
  client.on("connect", () => {
    if (gen !== generation) return;
    if (statuses[role] !== "ready" && statuses[role] !== "error") statuses[role] = "connecting";
  });
  client.on("reconnecting", () => {
    if (gen !== generation) return;
    if (statuses[role] !== "error") statuses[role] = "connecting";
  });
  client.on("error", (error) => {
    if (gen !== generation) return;
    statuses[role] = "error";
    logErrorOnce(error);
  });
  client.on("close", () => {
    if (gen !== generation) return;
    if (!closing && statuses[role] === "ready") statuses[role] = "connecting";
  });
  client.on("end", () => {
    if (gen !== generation) return;
    if (!closing) statuses[role] = "error";
  });
}

export function initRedis(options = {}) {
  if (clients) return clients;
  const url = options.url !== undefined ? options.url : config.redisUrl;
  if (!url) {
    enabled = false;
    return null;
  }
  const createClient = options.createClient || ((clientUrl, clientOpts) => new Redis(clientUrl, clientOpts));
  enabled = true;
  closing = false;
  generation += 1;
  const gen = generation;
  const created = {};
  try {
    for (const role of roles) {
      created[role] = createClient(url, clientOptions(role), role);
      watchClient(role, created[role], gen);
    }
  } catch (error) {
    for (const role of roles) {
      if (created[role] && typeof created[role].disconnect === "function") {
        try {
          created[role].disconnect();
        } catch {
        }
      }
      statuses[role] = "error";
    }
    clients = null;
    logErrorOnce(error);
    return null;
  }
  clients = created;
  noteReady();
  return clients;
}

export function getRedis() {
  return clients;
}

export function redisHealth() {
  const status = currentStatus();
  return { status, enabled, ready: status === "ready" };
}

export function isRedisReady() {
  return currentStatus() === "ready";
}

async function closeClient(client) {
  if (!client) return;
  let quitDone = false;
  if (typeof client.quit === "function") {
    let timer;
    try {
      quitDone = await Promise.race([
        Promise.resolve().then(() => client.quit()).then(() => true),
        new Promise((resolve) => {
          timer = setTimeout(() => resolve(false), 2000);
        })
      ]);
    } catch {
    } finally {
      clearTimeout(timer);
    }
  }
  if (!quitDone && typeof client.disconnect === "function") {
    try {
      client.disconnect();
    } catch {
    }
  }
}

export async function closeRedis() {
  const current = clients;
  generation += 1;
  clients = null;
  enabled = false;
  closing = true;
  errorLogged = false;
  readyLogged = false;
  statuses = { command: "disabled", pub: "disabled", sub: "disabled" };
  if (!current) return;
  await Promise.allSettled(roles.map((role) => closeClient(current[role])));
}
