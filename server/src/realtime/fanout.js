import { getRedis } from "../redis.js";

export const FANOUT_CHANNEL = "krikbuzz:fanout";

const subscriptionRefs = new WeakMap();

function isRefKey(client) {
  return (typeof client === "object" && client !== null) || typeof client === "function";
}

function acquireSubscriptionRef(client, channel) {
  if (!isRefKey(client)) return 1;
  let byChannel = subscriptionRefs.get(client);
  if (!byChannel) {
    byChannel = new Map();
    subscriptionRefs.set(client, byChannel);
  }
  const next = (byChannel.get(channel) || 0) + 1;
  byChannel.set(channel, next);
  return next;
}

function releaseSubscriptionRef(client, channel) {
  if (!isRefKey(client)) return 0;
  const byChannel = subscriptionRefs.get(client);
  if (!byChannel || !byChannel.has(channel)) return 0;
  const next = byChannel.get(channel) - 1;
  if (next <= 0) {
    byChannel.delete(channel);
    return 0;
  }
  byChannel.set(channel, next);
  return next;
}

export function createMemoryFanoutBus() {
  const handlers = new Set();
  return {
    publish(envelope) {
      for (const handler of [...handlers]) {
        try {
          handler(envelope);
        } catch {
        }
      }
      return true;
    },
    subscribe(handler) {
      handlers.add(handler);
      return () => {
        handlers.delete(handler);
      };
    },
    subscriberCount() {
      return handlers.size;
    }
  };
}

export function createRedisFanoutBus(options = {}) {
  const channel = options.channel || FANOUT_CHANNEL;
  const getClients = options.getClients || getRedis;
  let handler = null;
  let boundClient = null;
  let subscribedClient = null;
  let boundListeners = null;
  let closed = false;
  let subscriptionToken = 0;

  function onMessage(messageChannel, raw) {
    if (messageChannel !== channel || !handler) return;
    let envelope;
    try {
      envelope = JSON.parse(raw);
    } catch {
      return;
    }
    try {
      handler(envelope);
    } catch {
    }
  }

  function trySubscribe(client) {
    if (!client || typeof client.subscribe !== "function") return;
    if (subscribedClient === client && client.status === "ready") return;
    try {
      const result = client.subscribe(channel);
      if (result && typeof result.then === "function") {
        result.then(
          () => {
            if (boundClient === client) subscribedClient = client;
          },
          () => {
            if (subscribedClient === client) subscribedClient = null;
          }
        );
      } else {
        subscribedClient = client;
      }
    } catch {
      if (subscribedClient === client) subscribedClient = null;
    }
  }

  function onReady(client) {
    if (boundClient !== client || closed) return;
    subscribedClient = null;
    trySubscribe(client);
  }

  function onClose(client) {
    if (subscribedClient === client) subscribedClient = null;
  }

  function unbind() {
    if (!boundClient) return;
    const client = boundClient;
    boundClient = null;
    subscribedClient = null;
    if (typeof client.removeListener === "function" && boundListeners) {
      client.removeListener("message", onMessage);
      client.removeListener("ready", boundListeners.ready);
      client.removeListener("close", boundListeners.close);
    }
    boundListeners = null;
    const remaining = releaseSubscriptionRef(client, channel);
    if (remaining === 0 && typeof client.unsubscribe === "function") {
      try {
        const result = client.unsubscribe(channel);
        if (result && typeof result.catch === "function") result.catch(() => {});
      } catch {
      }
    }
  }

  function ensureBound() {
    if (!handler || closed) return null;
    let clients = null;
    try {
      clients = getClients();
    } catch {
      return null;
    }
    const client = clients && clients.sub ? clients.sub : null;
    if (!client) return null;
    if (client === boundClient) {
      trySubscribe(client);
      return client;
    }
    unbind();
    boundClient = client;
    acquireSubscriptionRef(client, channel);
    if (typeof client.on === "function") {
      boundListeners = {
        ready: () => onReady(client),
        close: () => onClose(client)
      };
      client.on("message", onMessage);
      client.on("ready", boundListeners.ready);
      client.on("close", boundListeners.close);
    }
    trySubscribe(client);
    return client;
  }

  return {
    channel,
    publish(envelope) {
      ensureBound();
      let clients = null;
      try {
        clients = getClients();
      } catch {
        return false;
      }
      const pub = clients && clients.pub ? clients.pub : null;
      if (!pub || typeof pub.publish !== "function") return false;
      try {
        const result = pub.publish(channel, JSON.stringify(envelope));
        if (result && typeof result.catch === "function") result.catch(() => {});
        return true;
      } catch {
        return false;
      }
    },
    subscribe(nextHandler) {
      subscriptionToken += 1;
      const token = subscriptionToken;
      handler = nextHandler;
      closed = false;
      ensureBound();
      return () => {
        if (token !== subscriptionToken) return;
        if (handler === nextHandler) handler = null;
        closed = true;
        unbind();
      };
    },
    refresh() {
      ensureBound();
    }
  };
}
