import WebSocket from "ws";

const base = (process.argv[2] || process.env.BASE_URL || "http://localhost:4000").replace(/\/$/, "");
const adminEmail = process.env.ADMIN_EMAIL || "admin@krikbuzz.live";
const adminPassword = process.env.ADMIN_PASSWORD || "admin12345";
let failures = 0;

function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures += 1;
  return ok;
}

async function call(method, path, { token, body } = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {})
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { json = null; }
  return { status: res.status, json, text };
}

function targetOver(match) {
  const legalBalls = match.score.legalBalls;
  const over = legalBalls % 6 === 0 ? legalBalls / 6 + 1 : Math.floor(legalBalls / 6) + 2;
  return { innings: match.innings, over };
}

async function main() {
  console.log(`Contract check against ${base}`);

  const health = await call("GET", "/api/health");
  check("health exact contract", health.status === 200 && health.text.trim() === '{"status":"ok"}', health.text.trim());

  const stamp = Date.now();
  const email = `contract-${stamp}@example.com`;
  const password = "contract-pass-123";
  const signup = await call("POST", "/api/auth/signup", { body: { name: "Contract Fan", email, password } });
  check("signup", signup.status === 201 && Boolean(signup.json?.token), `status ${signup.status}`);
  const login = await call("POST", "/api/auth/login", { body: { email, password } });
  check("login", login.status === 200 && Boolean(login.json?.token), `status ${login.status}`);
  const fanToken = login.json?.token || signup.json?.token;

  const matches = await call("GET", "/api/matches");
  const demo = matches.json?.matches?.find((match) => match.id === "demo");
  check("matches lists demo live", matches.status === 200 && Boolean(demo), `status ${matches.status}`);

  const matchRes = await call("GET", "/api/matches/demo");
  const match = matchRes.json?.match;
  check("demo match view", matchRes.status === 200 && typeof match?.currentSeq === "number",
    match ? `${match.battingTeam} ${match.score.runs}/${match.score.wickets} in ${match.score.overs} overs, seq ${match.currentSeq}` : `status ${matchRes.status}`);

  const since = Math.max((match?.currentSeq || 1) - 1, 0);
  const balls = await call("GET", `/api/matches/demo/balls?since=${since}`);
  const ballList = balls.json?.balls || [];
  check("balls since seq", balls.status === 200 && ballList.every((ball) => ball.seq > since && ball.type === "ball"),
    `${ballList.length} balls after seq ${since}`);

  let predicted = null;
  for (let attempt = 0; attempt < 3 && !predicted; attempt += 1) {
    const fresh = (await call("GET", "/api/matches/demo")).json.match;
    const target = targetOver(fresh);
    const res = await call("POST", "/api/matches/demo/predictions", {
      token: fanToken,
      body: { innings: target.innings, over: target.over, bucket: "6-10" }
    });
    if (res.status === 201) predicted = { target, res };
    else if (res.status === 409) predicted = { target, res };
    else if (attempt === 2) predicted = { target, res };
  }
  check("predict next over", predicted && (predicted.res.status === 201 || predicted.res.status === 409),
    predicted ? `innings ${predicted.target.innings} over ${predicted.target.over}, status ${predicted.res.status}` : "no attempt");

  const leaderboard = await call("GET", "/api/matches/demo/leaderboard", { token: fanToken });
  check("leaderboard", leaderboard.status === 200 && Array.isArray(leaderboard.json?.leaderboard),
    `${leaderboard.json?.leaderboard?.length ?? 0} rows`);

  const chat = await call("POST", "/api/matches/demo/chat", { token: fanToken, body: { text: `Contract check ${stamp}, great match` } });
  check("chat clean message", chat.status === 201, `status ${chat.status}`);
  const abusive = await call("POST", "/api/matches/demo/chat", { token: fanToken, body: { text: "fuck off" } });
  check("chat abusive blocked 422", abusive.status === 422, `status ${abusive.status}`);
  const history = await call("GET", "/api/matches/demo/chat?limit=50");
  check("chat history guest readable, abuse absent",
    history.status === 200 && !(history.json?.messages || []).some((message) => message.text === "fuck off"),
    `status ${history.status}`);

  const ask = await call("POST", "/api/matches/demo/ask", { token: fanToken, body: { question: "What is the score?" } });
  check("ask grounded", ask.status === 200 && ask.json?.grounded === true, ask.json?.answer || `status ${ask.status}`);
  const refusal = await call("POST", "/api/matches/demo/ask", { token: fanToken, body: { question: "Will it rain tomorrow?" } });
  check("ask refusal", refusal.status === 200 && refusal.json?.grounded === false, refusal.json?.answer || `status ${refusal.status}`);

  const fanSimulate = await call("POST", "/api/matches/demo/simulate", { token: fanToken, body: { action: "ball" } });
  check("simulate forbidden for fan", fanSimulate.status === 403, `status ${fanSimulate.status}`);

  const adminLogin = await call("POST", "/api/auth/login", { body: { email: adminEmail, password: adminPassword } });
  check("admin login", adminLogin.status === 200 && adminLogin.json?.user?.role === "admin", `status ${adminLogin.status}`);
  const adminToken = adminLogin.json?.token;

  if (adminToken) {
    const sim = await call("POST", "/api/matches/demo/simulate", { token: adminToken, body: { action: "ball" } });
    check("simulate allowed for admin", sim.status === 200, `status ${sim.status}`);
  } else {
    check("simulate allowed for admin", false, "no admin token");
  }

  const wsResult = await new Promise((resolve) => {
    const wsBase = base.replace(/^http/, "ws");
    const startSeq = Math.max((match?.currentSeq || 1) - 2, 0);
    const ws = new WebSocket(`${wsBase}/ws?matchId=demo&since=${startSeq}`);
    const seqs = [];
    let caughtUp = false;
    let liveAfterCaughtUp = false;
    const timer = setTimeout(() => { ws.terminate(); resolve({ seqs, caughtUp, liveAfterCaughtUp, timeout: true }); }, 12000);
    ws.on("message", async (data) => {
      const message = JSON.parse(data.toString());
      if (message.type === "ball") {
        if (caughtUp) liveAfterCaughtUp = true;
        seqs.push(message.seq);
        if (caughtUp && liveAfterCaughtUp) {
          clearTimeout(timer);
          ws.close();
          resolve({ seqs, caughtUp, liveAfterCaughtUp });
        }
      }
      if (message.type === "caught_up" && !caughtUp) {
        caughtUp = true;
        if (adminToken) {
          await call("POST", "/api/matches/demo/simulate", { token: adminToken, body: { action: "ball" } });
        }
      }
    });
    ws.on("error", (error) => {
      clearTimeout(timer);
      resolve({ seqs, caughtUp, liveAfterCaughtUp, error: error.message });
    });
  });
  const increasing = wsResult.seqs.every((seq, index) => index === 0 || seq > wsResult.seqs[index - 1]);
  check("websocket replay then live", wsResult.caughtUp && wsResult.liveAfterCaughtUp && increasing,
    `seqs ${wsResult.seqs.join(",")}${wsResult.error ? ` error ${wsResult.error}` : ""}`);

  console.log(failures === 0 ? "ALL CHECKS PASSED" : `${failures} CHECK(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error("FAIL contract check crashed", error);
  process.exit(1);
});
