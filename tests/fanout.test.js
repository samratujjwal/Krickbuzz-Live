import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it } from "vitest";
import {
  createHub,
  createMemoryFanoutBus,
  createRedisFanoutBus,
  FANOUT_CHANNEL
} from "../server/src/realtime/hub.js";
import { closeRedis, initRedis, isRedisReady } from "../server/src/redis.js";

const hubs = [];

function track(hub) {
  hubs.push(hub);
  return hub;
}

function makeClient() {
  const received = [];
  return {
    received,
    send(payload) {
      received.push(payload);
    },
    parsed() {
      return received.map((payload) => JSON.parse(payload));
    }
  };
}

function chatMessage(id, text = "hello") {
  return {
    type: "chat",
    message: {
      id,
      matchId: "demo",
      userId: "user-1",
      name: "Fan",
      text,
      createdAt: "2026-12-21T00:00:00.000Z"
    }
  };
}

function ballMessage(seq) {
  return { type: "ball", seq, matchId: "demo", runs: 1, commentary: `ball ${seq}` };
}

function leaderboardMessage() {
  return {
    type: "leaderboard",
    matchId: "demo",
    leaderboard: [{ userId: "user-1", name: "Fan", totalPoints: 30 }]
  };
}

function predictionScoredMessage() {
  return {
    type: "prediction_scored",
    matchId: "demo",
    seq: 12,
    points: 10
  };
}

function makeThrowingClient() {
  const client = { terminateCalls: 0, ws: null };
  client.ws = {
    readyState: 1,
    bufferedAmount: 0,
    send() {
      throw new Error("socket broken");
    },
    terminate() {
      client.terminateCalls += 1;
    }
  };
  return client;
}

function makeRedisClients() {
  const sub = new EventEmitter();
  sub.status = "ready";
  sub.subscribed = false;
  sub.subscribeCalls = [];
  sub.unsubscribeCalls = [];
  sub.subscribe = (channel) => {
    sub.subscribeCalls.push(channel);
    sub.subscribed = true;
    return Promise.resolve(1);
  };
  sub.unsubscribe = (channel) => {
    sub.unsubscribeCalls.push(channel);
    sub.subscribed = false;
    return Promise.resolve(0);
  };
  const pub = {
    publishCalls: [],
    publish(channel, raw) {
      pub.publishCalls.push([channel, raw]);
      return Promise.resolve(1);
    }
  };
  return { clients: { pub, sub }, pub, sub };
}

function emitFanout(sub, envelope) {
  if (sub.subscribed) sub.emit("message", FANOUT_CHANNEL, JSON.stringify(envelope));
}

function ballFixture(seq) {
  return {
    _id: `ball-${seq}`,
    matchId: "demo",
    matchNumber: 1,
    seq,
    innings: 1,
    over: 2,
    ballInOver: 1,
    legal: true,
    runs: 4,
    batRuns: 4,
    extraType: null,
    extraRuns: 0,
    wicket: null,
    batter: "Striker",
    bowler: "Bowler",
    commentary: "Driven through covers for four.",
    commentarySource: "template",
    scoreAfter: { runs: 46, wickets: 1, legalBalls: 13 },
    createdAt: "2026-12-21T00:00:00.000Z"
  };
}

function matchFixture(seq) {
  return {
    _id: "demo",
    matchNumber: 1,
    status: "live",
    result: null,
    innings: {
      battingTeamIndex: 0,
      number: 1,
      runs: 46,
      wickets: 1,
      legalBalls: 13,
      target: null,
      strikerIndex: 0,
      nonStrikerIndex: 1,
      bowlerIndex: 0,
      thisOver: ["4"],
      lastWicket: null
    },
    firstInningsScore: null,
    currentSeq: seq,
    updatedAt: "2026-12-21T00:00:00.000Z"
  };
}

function pairOnBus() {
  const bus = createMemoryFanoutBus();
  const hubA = track(createHub({ instanceId: "instance-a", bus }));
  const hubB = track(createHub({ instanceId: "instance-b", bus }));
  return { bus, hubA, hubB };
}

async function waitFor(condition, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (!condition() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return condition();
}

afterEach(() => {
  while (hubs.length > 0) hubs.pop().close();
});

describe("fanout over a shared memory bus", () => {
  it("delivers chat published on A to B exactly once and to A exactly once", () => {
    const { hubA, hubB } = pairOnBus();
    const clientA = makeClient();
    const clientB = makeClient();
    hubA.addClient("demo", clientA);
    hubB.addClient("demo", clientB);
    const delivered = hubA.publishMessage("demo", chatMessage("chat-1"));
    expect(delivered).toBe(1);
    expect(clientA.parsed()).toEqual([chatMessage("chat-1")]);
    expect(clientB.parsed()).toEqual([chatMessage("chat-1")]);
  });

  it("publishes a tagged envelope carrying origin, matchId, id and string payload", () => {
    const { bus, hubA } = pairOnBus();
    const envelopes = [];
    bus.subscribe((envelope) => envelopes.push(envelope));
    hubA.publishMessage("demo", chatMessage("chat-tagged"));
    expect(envelopes).toHaveLength(1);
    expect(envelopes[0].origin).toBe("instance-a");
    expect(envelopes[0].matchId).toBe("demo");
    expect(typeof envelopes[0].id).toBe("string");
    expect(envelopes[0].id.length).toBeGreaterThan(0);
    expect(typeof envelopes[0].payload).toBe("string");
    expect(JSON.parse(envelopes[0].payload)).toEqual(chatMessage("chat-tagged"));
  });

  it("crosses instances once with an identical payload for publishBall", () => {
    const { hubA, hubB } = pairOnBus();
    const clientA = makeClient();
    const clientB = makeClient();
    hubA.addClient("demo", clientA);
    hubB.addClient("demo", clientB);
    hubA.publishBall(ballFixture(7), matchFixture(7));
    expect(clientA.received).toHaveLength(1);
    expect(clientB.received).toHaveLength(1);
    expect(clientB.received[0]).toBe(clientA.received[0]);
    const parsed = JSON.parse(clientB.received[0]);
    expect(parsed.type).toBe("ball");
    expect(parsed.seq).toBe(7);
    expect(parsed.match.currentSeq).toBe(7);
    expect(parsed.match.score.runs).toBe(46);
  });

  it("keeps rooms isolated across instances", () => {
    const { hubA, hubB } = pairOnBus();
    const demoOnB = makeClient();
    const otherOnB = makeClient();
    const otherOnA = makeClient();
    hubB.addClient("demo", demoOnB);
    hubB.addClient("match-2", otherOnB);
    hubA.addClient("match-2", otherOnA);
    hubA.publishMessage("demo", chatMessage("chat-room"));
    expect(demoOnB.parsed()).toEqual([chatMessage("chat-room")]);
    expect(otherOnB.received).toHaveLength(0);
    expect(otherOnA.received).toHaveLength(0);
  });

  it("delivers only once when the bus delivers the same envelope twice", () => {
    const { bus, hubA, hubB } = pairOnBus();
    const envelopes = [];
    bus.subscribe((envelope) => envelopes.push(envelope));
    const clientA = makeClient();
    const clientB = makeClient();
    hubA.addClient("demo", clientA);
    hubB.addClient("demo", clientB);
    hubA.publishMessage("demo", chatMessage("chat-duplicate-bus"));
    bus.publish(envelopes[0]);
    bus.publish(envelopes[0]);
    expect(clientA.received).toHaveLength(1);
    expect(clientB.received).toHaveLength(1);
  });

  it("delivers only once when receiveRemote gets the same envelope twice", () => {
    const { hubB } = pairOnBus();
    const clientB = makeClient();
    hubB.addClient("demo", clientB);
    const envelope = {
      origin: "instance-x",
      matchId: "demo",
      id: "instance-x:nonce:1",
      payload: JSON.stringify(chatMessage("chat-duplicate-remote"))
    };
    expect(hubB.receiveRemote(envelope)).toBe(1);
    expect(hubB.receiveRemote(envelope)).toBe(0);
    expect(clientB.parsed()).toEqual([chatMessage("chat-duplicate-remote")]);
  });

  it("dedupes the same ball seq from another origin and delivers a different seq", () => {
    const { hubA, hubB } = pairOnBus();
    const clientB = makeClient();
    hubB.addClient("demo", clientB);
    hubA.publishMessage("demo", ballMessage(10));
    expect(clientB.parsed()).toEqual([ballMessage(10)]);
    const sameSeq = {
      origin: "instance-c",
      matchId: "demo",
      id: "instance-c:nonce:1",
      payload: JSON.stringify(ballMessage(10))
    };
    expect(hubB.receiveRemote(sameSeq)).toBe(0);
    const nextSeq = {
      origin: "instance-c",
      matchId: "demo",
      id: "instance-c:nonce:2",
      payload: JSON.stringify(ballMessage(11))
    };
    expect(hubB.receiveRemote(nextSeq)).toBe(1);
    expect(clientB.parsed()).toEqual([ballMessage(10), ballMessage(11)]);
  });

  it("dedupes commentary_update by seq independently of the ball seq", () => {
    const { hubA, hubB } = pairOnBus();
    const clientB = makeClient();
    hubB.addClient("demo", clientB);
    hubA.publishMessage("demo", ballMessage(20));
    const commentary = { type: "commentary_update", seq: 20, commentary: "AI line" };
    hubA.publishMessage("demo", commentary);
    hubA.publishMessage("demo", commentary);
    expect(clientB.parsed()).toEqual([ballMessage(20), commentary]);
  });

  it("dedupes the same chat message id arriving from another origin", () => {
    const { hubA, hubB } = pairOnBus();
    const clientB = makeClient();
    hubB.addClient("demo", clientB);
    hubA.publishMessage("demo", chatMessage("chat-same-id"));
    const replayed = {
      origin: "instance-c",
      matchId: "demo",
      id: "instance-c:nonce:9",
      payload: JSON.stringify(chatMessage("chat-same-id"))
    };
    expect(hubB.receiveRemote(replayed)).toBe(0);
    expect(clientB.received).toHaveLength(1);
  });

  it("ignores an envelope tagged with its own instanceId", () => {
    const { hubB } = pairOnBus();
    const clientB = makeClient();
    hubB.addClient("demo", clientB);
    const ownEnvelope = {
      origin: "instance-b",
      matchId: "demo",
      id: "instance-b:nonce:1",
      payload: JSON.stringify(chatMessage("chat-own-origin"))
    };
    expect(hubB.receiveRemote(ownEnvelope)).toBe(0);
    expect(clientB.received).toHaveLength(0);
  });

  it("does not cross-deliver between hubs sharing one instanceId on one bus", () => {
    const bus = createMemoryFanoutBus();
    const first = track(createHub({ instanceId: "instance-same", bus }));
    const second = track(createHub({ instanceId: "instance-same", bus }));
    const clientFirst = makeClient();
    const clientSecond = makeClient();
    first.addClient("demo", clientFirst);
    second.addClient("demo", clientSecond);
    first.publishMessage("demo", chatMessage("chat-same-instance"));
    expect(clientFirst.received).toHaveLength(1);
    expect(clientSecond.received).toHaveLength(0);
  });

  it("does not dedupe repeated leaderboard messages across instances", () => {
    const { hubA, hubB } = pairOnBus();
    const clientA = makeClient();
    const clientB = makeClient();
    hubA.addClient("demo", clientA);
    hubB.addClient("demo", clientB);
    hubA.publishMessage("demo", leaderboardMessage());
    hubA.publishMessage("demo", leaderboardMessage());
    expect(clientA.parsed()).toEqual([leaderboardMessage(), leaderboardMessage()]);
    expect(clientB.parsed()).toEqual([leaderboardMessage(), leaderboardMessage()]);
  });

  it("dedupes a repeated local publish at the origin for commentary, ball and chat", () => {
    const { hubA, hubB } = pairOnBus();
    const clientA = makeClient();
    const clientB = makeClient();
    hubA.addClient("demo", clientA);
    hubB.addClient("demo", clientB);
    const commentary = { type: "commentary_update", seq: 40, commentary: "AI line" };
    expect(hubA.publishMessage("demo", commentary)).toBe(1);
    expect(hubA.publishMessage("demo", commentary)).toBe(0);
    expect(hubA.publishMessage("demo", ballMessage(40))).toBe(1);
    expect(hubA.publishMessage("demo", ballMessage(40))).toBe(0);
    expect(hubA.publishMessage("demo", chatMessage("chat-local-duplicate"))).toBe(1);
    expect(hubA.publishMessage("demo", chatMessage("chat-local-duplicate"))).toBe(0);
    const expected = [commentary, ballMessage(40), chatMessage("chat-local-duplicate")];
    expect(clientA.parsed()).toEqual(expected);
    expect(clientB.parsed()).toEqual(expected);
  });

  it("delivers a dual-origin ball seq once on both sides", () => {
    const { hubA, hubB } = pairOnBus();
    const clientA = makeClient();
    const clientB = makeClient();
    hubA.addClient("demo", clientA);
    hubB.addClient("demo", clientB);
    expect(hubA.publishMessage("demo", ballMessage(50))).toBe(1);
    expect(hubB.publishMessage("demo", ballMessage(50))).toBe(0);
    expect(clientA.parsed()).toEqual([ballMessage(50)]);
    expect(clientB.parsed()).toEqual([ballMessage(50)]);
    expect(hubB.publishMessage("demo", ballMessage(51))).toBe(1);
    expect(hubA.publishMessage("demo", ballMessage(51))).toBe(0);
    expect(clientA.parsed()).toEqual([ballMessage(50), ballMessage(51)]);
    expect(clientB.parsed()).toEqual([ballMessage(50), ballMessage(51)]);
  });

  it("still delivers repeated prediction_scored messages locally and remotely", () => {
    const { hubA, hubB } = pairOnBus();
    const clientA = makeClient();
    const clientB = makeClient();
    hubA.addClient("demo", clientA);
    hubB.addClient("demo", clientB);
    expect(hubA.publishMessage("demo", predictionScoredMessage())).toBe(1);
    expect(hubA.publishMessage("demo", predictionScoredMessage())).toBe(1);
    expect(hubA.publishMessage("demo", leaderboardMessage())).toBe(1);
    expect(hubA.publishMessage("demo", leaderboardMessage())).toBe(1);
    const expected = [
      predictionScoredMessage(),
      predictionScoredMessage(),
      leaderboardMessage(),
      leaderboardMessage()
    ];
    expect(clientA.parsed()).toEqual(expected);
    expect(clientB.parsed()).toEqual(expected);
  });

  it("does not let a throwing client starve good local or remote clients", () => {
    const { hubA, hubB } = pairOnBus();
    const throwingA = makeThrowingClient();
    const throwingB = makeThrowingClient();
    const clientA = makeClient();
    const clientB = makeClient();
    hubA.addClient("demo", throwingA);
    hubA.addClient("demo", clientA);
    hubB.addClient("demo", throwingB);
    hubB.addClient("demo", clientB);
    let delivered = null;
    expect(() => {
      delivered = hubA.publishMessage("demo", chatMessage("chat-throwing-client"));
    }).not.toThrow();
    expect(delivered).toBe(1);
    expect(clientA.parsed()).toEqual([chatMessage("chat-throwing-client")]);
    expect(clientB.parsed()).toEqual([chatMessage("chat-throwing-client")]);
    expect(throwingA.terminateCalls).toBe(1);
    expect(throwingB.terminateCalls).toBe(1);
    expect(hubA.clientCount("demo")).toBe(1);
    expect(hubB.clientCount("demo")).toBe(1);
    expect(() =>
      hubA.publishMessage("demo", chatMessage("chat-after-throwing-client"))
    ).not.toThrow();
    expect(clientA.parsed()).toEqual([
      chatMessage("chat-throwing-client"),
      chatMessage("chat-after-throwing-client")
    ]);
    expect(clientB.parsed()).toEqual([
      chatMessage("chat-throwing-client"),
      chatMessage("chat-after-throwing-client")
    ]);
    expect(throwingA.terminateCalls).toBe(1);
    expect(throwingB.terminateCalls).toBe(1);
  });

  it("drops malformed remote envelopes and payloads without throwing or poisoning seen", () => {
    const { hubB } = pairOnBus();
    const clientB = makeClient();
    hubB.addClient("demo", clientB);
    const validPayload = JSON.stringify(chatMessage("chat-after-malformed"));
    const base = { origin: "instance-x", matchId: "demo", id: "instance-x:nonce:malformed" };
    const malformed = [
      [],
      { ...base, payload: "not-json" },
      { ...base, payload: JSON.stringify("hello") },
      { ...base, payload: "null" },
      { ...base, payload: "{}" },
      { ...base, payload: "[]" },
      { ...base, payload: "123" },
      { ...base, payload: JSON.stringify({ type: 123 }) },
      { ...base, payload: JSON.stringify({ type: "" }) },
      { ...base, payload: 123 },
      { ...base, message: "not-json" },
      { ...base, message: {} },
      { matchId: "demo", id: "instance-x:nonce:no-origin", payload: validPayload },
      { origin: "", matchId: "demo", id: "instance-x:nonce:empty-origin", payload: validPayload },
      { origin: 123, matchId: "demo", id: "instance-x:nonce:bad-origin", payload: validPayload },
      { origin: null, matchId: "demo", id: "instance-x:nonce:null-origin", payload: validPayload },
      { origin: "instance-x", id: "instance-x:nonce:no-match", payload: validPayload },
      { origin: "instance-x", matchId: 123, id: "instance-x:nonce:bad-match", payload: validPayload },
      { origin: "instance-x", matchId: null, id: "instance-x:nonce:null-match", payload: validPayload },
      { origin: "instance-x", matchId: "demo", payload: validPayload },
      { origin: "instance-x", matchId: "demo", id: "", payload: validPayload },
      { origin: "instance-x", matchId: "demo", id: null, payload: validPayload }
    ];
    for (const envelope of malformed) {
      expect(() => hubB.receiveRemote(envelope)).not.toThrow();
      expect(hubB.receiveRemote(envelope)).toBe(0);
    }
    expect(clientB.received).toHaveLength(0);
    expect(hubB.receiveRemote({ ...base, payload: validPayload })).toBe(1);
    expect(clientB.parsed()).toEqual([chatMessage("chat-after-malformed")]);
  });

  it("reaches the other instance when the publishing instance has zero local sockets", () => {
    const { hubA, hubB } = pairOnBus();
    const clientB = makeClient();
    hubB.addClient("demo", clientB);
    expect(hubA.clientCount("demo")).toBe(0);
    const delivered = hubA.publishMessage("demo", chatMessage("chat-no-local"));
    expect(delivered).toBe(0);
    expect(clientB.parsed()).toEqual([chatMessage("chat-no-local")]);
  });

  it("crosses instances for a string payload", () => {
    const { hubA, hubB } = pairOnBus();
    const clientB = makeClient();
    hubB.addClient("demo", clientB);
    hubA.publishMessage("demo", JSON.stringify(chatMessage("chat-string")));
    expect(clientB.parsed()).toEqual([chatMessage("chat-string")]);
  });

  it("buffers a remote ball for a client that is not ready yet", () => {
    const { hubA, hubB } = pairOnBus();
    const readyClient = makeClient();
    const bufferingClient = { ...makeClient(), ready: false, buffer: [] };
    hubB.addClient("demo", readyClient);
    hubB.addClient("demo", bufferingClient);
    hubA.publishMessage("demo", ballMessage(30));
    expect(readyClient.parsed()).toEqual([ballMessage(30)]);
    expect(bufferingClient.received).toHaveLength(0);
    expect(bufferingClient.buffer).toEqual([ballMessage(30)]);
  });

  it("stops delivering to a removed client", () => {
    const { hubA, hubB } = pairOnBus();
    const clientB = makeClient();
    hubB.addClient("demo", clientB);
    expect(hubB.removeClient("demo", clientB)).toBe(true);
    hubA.publishMessage("demo", chatMessage("chat-removed"));
    expect(clientB.received).toHaveLength(0);
  });

  it("ignores malformed envelopes without throwing", () => {
    const { hubB } = pairOnBus();
    const clientB = makeClient();
    hubB.addClient("demo", clientB);
    expect(hubB.receiveRemote(null)).toBe(0);
    expect(hubB.receiveRemote(undefined)).toBe(0);
    expect(hubB.receiveRemote("not-an-envelope")).toBe(0);
    expect(hubB.receiveRemote({})).toBe(0);
    expect(hubB.receiveRemote({ origin: "instance-x", payload: "{}" })).toBe(0);
    expect(hubB.receiveRemote({ origin: "instance-x", matchId: "demo" })).toBe(0);
    expect(clientB.received).toHaveLength(0);
  });

  it("unsubscribes on close so nothing is delivered afterwards", () => {
    const { bus, hubA, hubB } = pairOnBus();
    const clientA = makeClient();
    const clientB = makeClient();
    hubA.addClient("demo", clientA);
    hubB.addClient("demo", clientB);
    expect(bus.subscriberCount()).toBe(2);
    hubB.close();
    expect(bus.subscriberCount()).toBe(1);
    hubA.publishMessage("demo", chatMessage("chat-after-close"));
    expect(clientA.received).toHaveLength(1);
    expect(clientB.received).toHaveLength(0);
    hubB.publishMessage("demo", chatMessage("chat-from-closed"));
    expect(clientA.received).toHaveLength(1);
  });
});

describe("fanout local-only and failing bus", () => {
  it("behaves as before with bus null and does not dedupe repeated leaderboard messages", () => {
    const hub = track(createHub({ instanceId: "instance-local", bus: null }));
    const other = track(createHub({ instanceId: "instance-local-2", bus: null }));
    const client = makeClient();
    const otherClient = makeClient();
    hub.addClient("demo", client);
    other.addClient("demo", otherClient);
    expect(hub.publishMessage("demo", chatMessage("chat-local"))).toBe(1);
    hub.publishMessage("demo", leaderboardMessage());
    hub.publishMessage("demo", leaderboardMessage());
    expect(client.parsed()).toEqual([
      chatMessage("chat-local"),
      leaderboardMessage(),
      leaderboardMessage()
    ]);
    expect(otherClient.received).toHaveLength(0);
  });

  it("still delivers locally and does not throw when bus publish throws or rejects", async () => {
    const throwingBus = {
      subscribe() {
        return () => {};
      },
      publish() {
        throw new Error("bus down");
      }
    };
    const hub = track(createHub({ instanceId: "instance-throwing", bus: throwingBus }));
    const client = makeClient();
    hub.addClient("demo", client);
    expect(() => hub.publishMessage("demo", chatMessage("chat-throwing-bus"))).not.toThrow();
    expect(client.parsed()).toEqual([chatMessage("chat-throwing-bus")]);
    const rejectingBus = {
      subscribe() {
        return () => {};
      },
      publish() {
        return Promise.reject(new Error("bus down async"));
      }
    };
    const rejectingHub = track(
      createHub({ instanceId: "instance-rejecting", bus: rejectingBus })
    );
    const rejectingClient = makeClient();
    rejectingHub.addClient("demo", rejectingClient);
    expect(() =>
      rejectingHub.publishMessage("demo", chatMessage("chat-rejecting-bus"))
    ).not.toThrow();
    expect(rejectingClient.parsed()).toEqual([chatMessage("chat-rejecting-bus")]);
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
});

describe("redis fanout bus subscription refcount", () => {
  it("keeps the shared channel subscribed until the last same-process hub closes", () => {
    const { clients, sub } = makeRedisClients();
    const getClients = () => clients;
    const hubA = track(
      createHub({ instanceId: "instance-redis-fake-a", bus: createRedisFanoutBus({ getClients }) })
    );
    const hubB = track(
      createHub({ instanceId: "instance-redis-fake-b", bus: createRedisFanoutBus({ getClients }) })
    );
    const clientA = makeClient();
    const clientB = makeClient();
    hubA.addClient("demo", clientA);
    hubB.addClient("demo", clientB);
    emitFanout(sub, {
      origin: "instance-x",
      matchId: "demo",
      id: "instance-x:nonce:redis-1",
      payload: JSON.stringify(chatMessage("chat-redis-shared-1"))
    });
    expect(clientA.parsed()).toEqual([chatMessage("chat-redis-shared-1")]);
    expect(clientB.parsed()).toEqual([chatMessage("chat-redis-shared-1")]);
    hubA.close();
    expect(sub.unsubscribeCalls).toEqual([]);
    expect(sub.subscribed).toBe(true);
    emitFanout(sub, {
      origin: "instance-x",
      matchId: "demo",
      id: "instance-x:nonce:redis-2",
      payload: JSON.stringify(chatMessage("chat-redis-shared-2"))
    });
    expect(clientA.parsed()).toEqual([chatMessage("chat-redis-shared-1")]);
    expect(clientB.parsed()).toEqual([
      chatMessage("chat-redis-shared-1"),
      chatMessage("chat-redis-shared-2")
    ]);
    hubB.close();
    expect(sub.unsubscribeCalls).toEqual([FANOUT_CHANNEL]);
    expect(sub.subscribed).toBe(false);
  });
});

describe.skipIf(!process.env.REDIS_URL)("redis fanout integration", () => {
  it("delivers chat between two hubs over real redis exactly once", async () => {
    const clients = initRedis({ url: process.env.REDIS_URL });
    expect(clients).not.toBeNull();
    try {
      expect(await waitFor(() => isRedisReady(), 10000)).toBe(true);
      const hubA = track(
        createHub({ instanceId: "instance-redis-a", bus: createRedisFanoutBus() })
      );
      const hubB = track(
        createHub({ instanceId: "instance-redis-b", bus: createRedisFanoutBus() })
      );
      const clientA = makeClient();
      const clientB = makeClient();
      hubA.addClient("demo", clientA);
      hubB.addClient("demo", clientB);
      const stamp = Date.now();
      let deliveredId = null;
      for (let attempt = 0; attempt < 40 && !deliveredId; attempt += 1) {
        const id = `chat-redis-${stamp}-${attempt}`;
        hubA.publishMessage("demo", chatMessage(id));
        const arrived = await waitFor(
          () => clientB.parsed().some((entry) => entry.message?.id === id),
          250
        );
        if (arrived) deliveredId = id;
      }
      expect(deliveredId).not.toBeNull();
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(
        clientB.parsed().filter((entry) => entry.message?.id === deliveredId)
      ).toHaveLength(1);
      expect(
        clientA.parsed().filter((entry) => entry.message?.id === deliveredId)
      ).toHaveLength(1);
    } finally {
      while (hubs.length > 0) hubs.pop().close();
      await closeRedis();
    }
  });
});
