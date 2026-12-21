import WebSocket from "ws";

const base = (process.argv[2] || process.env.BASE_URL || "http://localhost:4000").replace(/\/$/, "");
const clientCount = Number(process.env.CLIENTS || 50);
const adminEmail = process.env.ADMIN_EMAIL || "admin@krikbuzz.live";
const adminPassword = process.env.ADMIN_PASSWORD || "admin12345";

function percentile(sorted, fraction) {
  if (sorted.length === 0) return 0;
  const index = Math.min(Math.ceil(fraction * sorted.length) - 1, sorted.length - 1);
  return sorted[Math.max(index, 0)];
}

async function adminToken() {
  try {
    const res = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: adminEmail, password: adminPassword })
    });
    if (!res.ok) return null;
    const json = await res.json();
    return json.token || null;
  } catch {
    return null;
  }
}

async function main() {
  console.log(`Load test: ${clientCount} websocket clients against ${base}`);
  const wsBase = base.replace(/^http/, "ws");
  const clients = [];
  let caughtUpCount = 0;
  let resolveAllCaughtUp;
  const allCaughtUp = new Promise((resolve) => { resolveAllCaughtUp = resolve; });
  const arrivals = [];
  let measuring = false;
  let triggerTime = null;

  for (let index = 0; index < clientCount; index += 1) {
    const ws = new WebSocket(`${wsBase}/ws?matchId=demo`);
    const client = { ws, caughtUp: false, received: false };
    clients.push(client);
    ws.on("message", (data) => {
      const message = JSON.parse(data.toString());
      if (message.type === "caught_up" && !client.caughtUp) {
        client.caughtUp = true;
        caughtUpCount += 1;
        if (caughtUpCount === clientCount) resolveAllCaughtUp();
      }
      if (measuring && message.type === "ball") {
        arrivals.push({ at: performance.now(), seq: message.seq, client });
      }
    });
    ws.on("error", (error) => console.error("client error", error.message));
  }

  const caughtUpTimeout = new Promise((resolve) => setTimeout(() => resolve(false), 20000));
  const ready = await Promise.race([allCaughtUp.then(() => true), caughtUpTimeout]);
  console.log(`${caughtUpCount}/${clientCount} clients caught up`);
  if (!ready) {
    console.log("FAIL not all clients caught up within 20s");
    for (const client of clients) client.ws.terminate();
    process.exit(1);
  }

  measuring = true;
  let targetSeq = null;
  const token = await adminToken();
  if (token) {
    triggerTime = performance.now();
    const res = await fetch(`${base}/api/matches/demo/simulate`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ action: "ball" })
    });
    console.log(`admin simulate trigger status ${res.status}`);
    if (res.ok) {
      const json = await res.json();
      targetSeq = json.ball?.seq ?? null;
    } else {
      triggerTime = null;
    }
  } else {
    console.log("admin login unavailable, waiting for next natural ball");
  }

  const matched = () => {
    const pool = targetSeq === null ? arrivals : arrivals.filter((arrival) => arrival.seq === targetSeq);
    const byClient = new Map();
    for (const arrival of pool) {
      if (!byClient.has(arrival.client)) byClient.set(arrival.client, arrival);
    }
    return [...byClient.values()];
  };
  const deadline = Date.now() + 15000;
  while (matched().length < clientCount && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const finalArrivals = matched();
  for (const client of clients) client.ws.terminate();

  if (finalArrivals.length < clientCount) {
    console.log(`FAIL only ${finalArrivals.length}/${clientCount} clients received the ball within 15s`);
    process.exit(1);
  }

  const firstArrival = Math.min(...finalArrivals.map((arrival) => arrival.at));
  const origin = triggerTime ?? firstArrival;
  const latencies = finalArrivals.map((arrival) => arrival.at - origin).sort((a, b) => a - b);
  const seqs = new Set(finalArrivals.map((arrival) => arrival.seq));
  const p50 = percentile(latencies, 0.5);
  const p95 = percentile(latencies, 0.95);
  const max = latencies[latencies.length - 1];
  console.log(`ball seq ${[...seqs].join(",")} reached ${finalArrivals.length}/${clientCount} clients`);
  console.log(`latency ms p50 ${p50.toFixed(1)} p95 ${p95.toFixed(1)} max ${max.toFixed(1)}${triggerTime ? " from simulate trigger" : " spread from first arrival"}`);
  const pass = p95 < 1000;
  console.log(pass ? "PASS p95 under 1000ms" : "FAIL p95 over 1000ms");
  process.exit(pass ? 0 : 1);
}

main().catch((error) => {
  console.error("FAIL load test crashed", error);
  process.exit(1);
});
