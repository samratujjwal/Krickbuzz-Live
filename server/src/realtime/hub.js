import { randomBytes } from "node:crypto";
import { WebSocketServer } from "ws";
import { config } from "../config.js";
import { Ball } from "../models.js";
import { ensureMatch } from "../engine/match-registry.js";
import { ballView, matchView } from "../views.js";
import { createRedisFanoutBus } from "./fanout.js";

export { createMemoryFanoutBus, createRedisFanoutBus, FANOUT_CHANNEL } from "./fanout.js";

const MAX_BUFFERED_BYTES = 1024 * 1024;
const DEFAULT_SEEN_LIMIT = 1000;

function terminateClient(client) {
  try {
    if (client.ws && typeof client.ws.terminate === "function") client.ws.terminate();
  } catch {
  }
}

function send(client, payload) {
  try {
    if (client.ws.readyState !== 1) return false;
    if (client.ws.bufferedAmount > MAX_BUFFERED_BYTES) {
      client.sendFailed = true;
      terminateClient(client);
      return false;
    }
    client.ws.send(payload);
    return true;
  } catch {
    client.sendFailed = true;
    terminateClient(client);
    return false;
  }
}

function parsePayload(payload) {
  try {
    return JSON.parse(payload);
  } catch {
    return null;
  }
}

function naturalKey(message) {
  if (!message || typeof message !== "object") return null;
  if ((message.type === "ball" || message.type === "commentary_update") && Number.isFinite(message.seq)) {
    return `${message.type}:${message.seq}`;
  }
  if (message.type === "chat" && message.message && message.message.id) {
    return `chat:${message.message.id}`;
  }
  if (
    message.type === "innings_summary" &&
    message.summary &&
    Number.isFinite(message.summary.matchNumber) &&
    Number.isFinite(message.summary.innings)
  ) {
    return `innings_summary:${message.summary.matchNumber}:${message.summary.innings}`;
  }
  return null;
}

async function replay(client, match, since) {
  if (since === null || since > match.currentSeq) {
    client.lastSent = match.currentSeq;
    send(client, JSON.stringify({ type: "snapshot", seq: match.currentSeq, match: matchView(match) }));
  } else {
    const missed = await Ball.find({ matchId: match._id, seq: { $gt: since } })
      .sort({ seq: 1 })
      .limit(5000);
    if (missed.length > 0 && missed[0].seq > since + 1) {
      client.lastSent = match.currentSeq;
      send(client, JSON.stringify({ type: "snapshot", seq: match.currentSeq, match: matchView(match) }));
    } else {
      for (const ball of missed) {
        if (client.ws.readyState !== 1) break;
        send(client, JSON.stringify(ballView(ball.toObject())));
        client.lastSent = ball.seq;
      }
      if (client.lastSent < since) client.lastSent = since;
    }
  }
  const buffered = client.buffer
    .filter((message) => message.seq > client.lastSent)
    .sort((a, b) => a.seq - b.seq);
  client.buffer = [];
  for (const message of buffered) {
    send(client, JSON.stringify(message));
    client.lastSent = message.seq;
  }
  client.ready = true;
  send(client, JSON.stringify({ type: "caught_up", seq: client.lastSent }));
}

export function createHub(options = {}) {
  const instanceId = options.instanceId || config.instanceId;
  const bus = options.bus !== undefined ? options.bus : createRedisFanoutBus();
  const seenLimit = Number.isInteger(options.seenLimit) && options.seenLimit > 0
    ? options.seenLimit
    : DEFAULT_SEEN_LIMIT;
  const nonce = randomBytes(6).toString("hex");
  const rooms = new Map();
  const seenByRoom = new Map();
  let counter = 0;
  let started = false;
  let closed = false;
  let unsubscribe = null;

  function roomFor(matchId) {
    if (!rooms.has(matchId)) rooms.set(matchId, new Set());
    return rooms.get(matchId);
  }

  function seenFor(matchId) {
    if (!seenByRoom.has(matchId)) seenByRoom.set(matchId, new Map());
    return seenByRoom.get(matchId);
  }

  function keysFor(envelopeId, message) {
    const keys = [];
    if (envelopeId) keys.push(`id:${envelopeId}`);
    const natural = naturalKey(message);
    if (natural) keys.push(natural);
    return keys;
  }

  function markSeen(matchId, keys) {
    const seen = seenFor(matchId);
    for (const key of keys) {
      if (seen.has(key)) seen.delete(key);
      seen.set(key, true);
      while (seen.size > seenLimit) {
        seen.delete(seen.keys().next().value);
      }
    }
  }

  function alreadySeen(matchId, keys) {
    const seen = seenByRoom.get(matchId);
    if (!seen) return false;
    return keys.some((key) => seen.has(key));
  }

  function deliverLocal(matchId, message, payload) {
    const room = rooms.get(matchId);
    if (!room) return 0;
    let delivered = 0;
    for (const client of [...room]) {
      try {
        if (!client.ready && message && message.type === "ball") {
          client.buffer.push(message);
        } else if (send(client, payload)) {
          delivered += 1;
        } else if (client.sendFailed) {
          room.delete(client);
        }
      } catch {
        room.delete(client);
        terminateClient(client);
      }
    }
    return delivered;
  }

  function receiveRemote(envelope) {
    try {
      if (!envelope || typeof envelope !== "object" || Array.isArray(envelope)) return 0;
      if (typeof envelope.origin !== "string" || envelope.origin.length === 0) return 0;
      if (envelope.origin === instanceId) return 0;
      if (typeof envelope.matchId !== "string" || envelope.matchId.length === 0) return 0;
      const idValid =
        (typeof envelope.id === "string" && envelope.id.length > 0) ||
        Number.isFinite(envelope.id);
      if (!idValid) return 0;
      const matchId = envelope.matchId;
      let payload = null;
      let message = null;
      if (typeof envelope.payload === "string") {
        payload = envelope.payload;
        message = parsePayload(payload);
      } else if (envelope.message !== undefined) {
        if (typeof envelope.message === "string") {
          payload = envelope.message;
          message = parsePayload(payload);
        } else {
          message = envelope.message;
          payload = JSON.stringify(message);
        }
      } else {
        return 0;
      }
      if (!message || typeof message !== "object" || Array.isArray(message)) return 0;
      if (typeof message.type !== "string" || message.type.length === 0) return 0;
      if (typeof payload !== "string") return 0;
      const keys = keysFor(envelope.id, message);
      if (keys.length > 0 && alreadySeen(matchId, keys)) return 0;
      markSeen(matchId, keys);
      return deliverLocal(matchId, message, payload);
    } catch {
      return 0;
    }
  }

  function start() {
    closed = false;
    if (!bus || started) {
      refresh();
      return;
    }
    try {
      const result = bus.subscribe(receiveRemote);
      if (typeof result === "function") {
        unsubscribe = result;
      } else if (result && typeof result.unsubscribe === "function") {
        unsubscribe = () => result.unsubscribe();
      } else if (result && typeof result.close === "function") {
        unsubscribe = () => result.close();
      } else {
        unsubscribe = null;
      }
      started = true;
    } catch {
      started = false;
      unsubscribe = null;
    }
  }

  function refresh() {
    if (!bus || closed || typeof bus.refresh !== "function") return;
    try {
      bus.refresh();
    } catch {
    }
  }

  function close() {
    closed = true;
    started = false;
    if (unsubscribe) {
      try {
        unsubscribe();
      } catch {
      }
      unsubscribe = null;
    }
    rooms.clear();
    seenByRoom.clear();
  }

  function publish(matchId, message) {
    const roomId = String(matchId);
    const payload = typeof message === "string" ? message : JSON.stringify(message);
    const parsed = typeof message === "string" ? parsePayload(message) : message;
    counter += 1;
    const envelope = {
      origin: instanceId,
      matchId: roomId,
      id: `${instanceId}:${nonce}:${counter}`,
      payload
    };
    const keys = keysFor(envelope.id, parsed);
    const duplicate = alreadySeen(roomId, keys);
    markSeen(roomId, keys);
    let delivered = 0;
    if (!duplicate) {
      try {
        delivered = deliverLocal(roomId, parsed, payload);
      } catch {
        delivered = 0;
      }
    }
    if (bus && !closed) {
      if (!started) start();
      else refresh();
      try {
        const result = bus.publish(envelope);
        if (result && typeof result.catch === "function") result.catch(() => {});
      } catch {
      }
    }
    return delivered;
  }

  function publishMessage(matchId, payload) {
    return publish(matchId, payload);
  }

  function publishBall(ball, match) {
    const message = { ...ballView(ball), match: matchView(match) };
    return publish(ball.matchId, message);
  }

  function clientCount(matchId) {
    return rooms.get(String(matchId))?.size || 0;
  }

  function addClient(matchId, client = {}) {
    if (!client.ws && typeof client.send === "function") {
      const sendFn = client.send.bind(client);
      client.ws = { readyState: 1, bufferedAmount: 0, send: sendFn, terminate() {} };
    }
    if (client.ready === undefined) client.ready = true;
    if (!Array.isArray(client.buffer)) client.buffer = [];
    if (client.lastSent === undefined) client.lastSent = 0;
    roomFor(String(matchId)).add(client);
    return client;
  }

  function removeClient(matchId, client) {
    const roomId = String(matchId);
    const room = rooms.get(roomId);
    if (!room) return false;
    const removed = room.delete(client);
    if (room.size === 0) rooms.delete(roomId);
    return removed;
  }

  function attachHub(server) {
    start();
    const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
    const heartbeat = setInterval(() => {
      for (const ws of wss.clients) {
        if (ws.readyState !== 1) continue;
        if (ws.isAlive === false) {
          ws.terminate();
          continue;
        }
        ws.isAlive = false;
        ws.ping();
      }
    }, 30000);
    heartbeat.unref?.();

    server.on("upgrade", (req, socket, head) => {
      const url = new URL(req.url, "http://localhost");
      if (url.pathname !== "/ws") {
        socket.destroy();
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit("connection", ws, req, url);
      });
    });

    wss.on("connection", async (ws, req, url) => {
      ws.isAlive = true;
      ws.on("pong", () => {
        ws.isAlive = true;
      });
      const matchId = (url.searchParams.get("matchId") || "demo").slice(0, 64);
      const sinceRaw = url.searchParams.get("since");
      const sinceNumber = sinceRaw === null ? null : Number(sinceRaw);
      const since = sinceNumber === null || Number.isNaN(sinceNumber) || sinceNumber < 0
        ? null
        : Math.floor(sinceNumber);
      const client = { ws, ready: false, buffer: [], lastSent: since || 0 };
      const room = roomFor(matchId);
      room.add(client);
      ws.on("close", () => {
        room.delete(client);
        if (room.size === 0) rooms.delete(matchId);
      });
      ws.on("error", () => {
        room.delete(client);
        ws.terminate();
      });
      try {
        const match = await ensureMatch(matchId);
        if (!match) {
          send(client, JSON.stringify({ type: "error", error: { code: "MATCH_NOT_FOUND", message: "Match not found" } }));
          ws.close(4404, "Match not found");
          return;
        }
        await replay(client, match.toObject(), since);
      } catch (error) {
        console.error("WebSocket replay failed", error);
        ws.close(1011, "Replay failed");
      }
    });

    return wss;
  }

  start();

  return {
    instanceId,
    publish,
    publishMessage,
    publishBall,
    clientCount,
    attachHub,
    attach: attachHub,
    addClient,
    removeClient,
    receiveRemote,
    start,
    close
  };
}

const defaultHub = createHub();

export function publish(matchId, message) {
  return defaultHub.publish(matchId, message);
}

export function publishMessage(matchId, payload) {
  return defaultHub.publishMessage(matchId, payload);
}

export function publishBall(ball, match) {
  return defaultHub.publishBall(ball, match);
}

export function clientCount(matchId) {
  return defaultHub.clientCount(matchId);
}

export function attachHub(server) {
  return defaultHub.attachHub(server);
}
