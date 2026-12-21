import { WebSocketServer } from "ws";
import { Ball, Match } from "../models.js";
import { ensureDemoMatch } from "../engine/simulator.js";
import { ballView, matchView } from "../views.js";

const rooms = new Map();

function roomFor(matchId) {
  if (!rooms.has(matchId)) rooms.set(matchId, new Set());
  return rooms.get(matchId);
}

const MAX_BUFFERED_BYTES = 1024 * 1024;

function send(client, payload) {
  if (client.ws.readyState !== 1) return false;
  if (client.ws.bufferedAmount > MAX_BUFFERED_BYTES) {
    client.ws.terminate();
    return false;
  }
  client.ws.send(payload);
  return true;
}

export function publish(matchId, message) {
  const payload = typeof message === "string" ? message : JSON.stringify(message);
  const room = rooms.get(matchId);
  if (!room) return 0;
  let delivered = 0;
  for (const client of room) {
    if (!client.ready && message && message.type === "ball") {
      client.buffer.push(message);
    } else if (send(client, payload)) {
      delivered += 1;
    }
  }
  return delivered;
}

export function publishMessage(matchId, payload) {
  return publish(matchId, payload);
}

export function publishBall(ball, match) {
  const message = { ...ballView(ball), match: matchView(match) };
  return publish(ball.matchId, message);
}

export function clientCount(matchId) {
  return rooms.get(matchId)?.size || 0;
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

export function attachHub(server) {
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
      if (matchId === "demo") await ensureDemoMatch();
      const match = await Match.findById(matchId);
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
