# Krikbuzz Live — Technical Architecture
Status: decided 21 Dec 2026, before Day 1 build. This becomes ARCHITECTURE.md in the repo.
Constraint set: ₹0 budget, 6 days, solo submission, live until 31 Jan, 50-client realtime test.

## 1. Architecture style
Modular monolith, single deployable. One Node process serves REST API, WebSocket hub,
simulator, AI gateway, and the built React frontend (same origin).
Why not microservices: one developer, 6 days, free tier has exactly one always-awake
service. Service boundaries exist as modules with explicit interfaces, so extraction
later is a deployment change, not a rewrite.

## 2. System diagram
See design/05-architecture.png. Ball flow:
Simulator tick (3s) → scoring engine (pure function) → persist ball (Mongo, unique seq)
→ publish to WS hub → fan-out to match room → clients apply in seq order.
Persist-before-publish is the core invariant: a ball a client has seen is always
recoverable from the database by seq. Never publish what is not stored.

## 3. Stack decisions (ADR summary)
- JavaScript ESM, not TypeScript: his stack, 6-day clock; Zod runtime validation at
  every boundary gives the safety that matters for an external test contract.
- Express + native ws: contract path is /ws; Socket.IO protocol would fail their client.
- MongoDB Atlas M0 + Mongoose: no compute-hour cap (simulator writes 24/7);
  unique indexes give us seq integrity and one-prediction-per-over for free.
- React + Vite, plain CSS with token variables: no Tailwind (his gap), no UI library.
- JWT (HS256) + bcrypt cost 12. Roles in token, re-checked in DB for admin actions.
- AI provider behind an interface (Groq primary, Gemini fallback), template engine
  as the always-available floor. Feed never blocks on AI.
- Render free single service + external keep-alive ping; Atlas M0; GitHub Actions CI.

## 4. Backend structure
server/src/
  index.js            boot: config → DB → seed → simulator → HTTP+WS listen
  config.js           env parsing, fail fast on missing secrets
  db.js               Mongoose connection, index sync
  models/             User, Match, Ball, Prediction, ChatMessage, Counter, AiQuota
  engine/             scoring.js (pure), simulator.js, commentaryTemplates.js
  realtime/           hub.js (rooms, replay, heartbeat), protocol.js
  ai/                 gateway.js, providers/groq.js, providers/gemini.js,
                      askService.js, moderation.js
  routes/             health, auth, matches, predictions, leaderboard, chat, ask, admin
  middleware/         auth.js, requireRole.js, validate.js, rateLimit.js, errors.js
  services/           predictionService.js, leaderboardService.js, retentionService.js
  utils/              ApiError.js, logger.js, rng.js (seedable for tests)
client/src/
  pages/ Live, Feed, Predict, Ranks, Chat, Ask
  components/ Scorebug, BallChip, ThisOver, PredictCard, BucketButton, FeedItem,
              RankRow, ChatBubble, AskAnswer, BottomNav, ScoreStrip, LoginSheet,
              ReconnectBanner, SkeletonScorebug
  hooks/ useMatchSocket.js (seq tracking, reconnect, replay), useAuth.js
  api.js, styles/tokens.css + app.css
tests/ unit (scoring, moderation, templates), contract (supertest, every endpoint),
       ws (replay, ordering), load (50 clients, latency percentiles)

## 5. Data model
users: _id, name, email (unique, lowercase), passwordHash, role fan|admin,
       totalPoints (denormalized, atomic $inc on scoring), createdAt
matches: _id "demo" (+ archived ids), teams[{code,name,players[]}], status
       live|innings_break|completed, innings, battingTeam, score{runs,wickets,
       legalBalls}, target, currentSeq, startedAt, updatedAt
balls: matchId, seq, innings, over, ballInOver, legal, runs, batRuns, extraType
       none|wide|noball, extraRuns, wicket{out,batter,kind}|null, batter, bowler,
       commentary, commentarySource template|llm, scoreAfter{runs,wickets,legalBalls},
       createdAt. Unique index (matchId, seq). Index (matchId, innings, over).
predictions: userId, matchId, innings, over, bucket "0-5"|"6-10"|"11+", runsScored,
       points, status open|locked|scored, createdAt.
       Unique index (userId, matchId, innings, over) — double prediction impossible
       at the database layer, not just in code.
chatMessages: matchId, userId, name (snapshot), text, createdAt.
       Index (matchId, createdAt). TTL/retention prune beyond last 1000 per match.
counters: _id "seq:demo", value — atomic findOneAndUpdate $inc for seq allocation.
aiQuota: _id date, llmCalls — daily cap enforcement across restarts.

Retention: balls pruned to last 5,000 per match by a periodic job (28,800/day would
fill Atlas 512 MB before 31 Jan). Innings aggregates live on the match document and
are never pruned. Replay window = retained window; documented trade-off.

## 6. API contract (exact, defensive)
Base: same origin. JSON everywhere. Error shape: {error:{code,message}}.
Auth: Authorization: Bearer <jwt>. Public reads, authenticated writes.
- GET /api/health → 200 {"status":"ok"} (exact, shallow, no DB check — their test)
- POST /api/auth/signup {email,password,name} → 201 {token,user{id,name,email,role}}
  409 email taken, 422 validation
- POST /api/auth/login {email,password} → 200 {token,user}; 401 generic (no user enumeration)
- GET /api/matches → {matches:[matchView]} demo first, always present
- GET /api/matches/:id → {match: matchView} (scorebug-ready: score, overs text,
  crr, projected/target, batsmen, bowler, thisOver chips, currentSeq)
- GET /api/matches/:id/balls?since=<seq>&limit=200 → {balls:[ballView]} ascending,
  every ball with seq > since; since omitted = latest 50
- POST /api/matches/:id/predictions {innings,over,bucket} auth →
  201 {prediction}; 409 already predicted; 423 over already started (locked);
  bucket accepted as "0-5"|"6-10"|"11+" exactly; innings/over validated against
  match state so a stale client fails loudly, not silently
- GET /api/matches/:id/leaderboard → {leaderboard:[{rank,userId,name,points,
  movement}], me:{rank,points}|null} sorted desc, ties by earliest reach
- POST /api/matches/:id/chat {text} auth → 201 {message}; 422 moderation block;
  429 rate limit with Retry-After
- GET /api/matches/:id/chat?limit=50 → {messages:[...]} ascending
- POST /api/matches/:id/ask {question} auth → 200 {answer, grounded:true,
  basedOn:{overs,score}}; refusal is still 200 with grounded:false and a plain
  refusal — never a fabricated number, never a 500 for an unanswerable question
- POST /api/matches/:id/simulate admin only {action:start|pause|ball|reset} →
  200 {match}; 403 for fans (tested), 401 unauthenticated
ballView: {seq,matchId,innings,over,ballInOver,legal,runs,extraType,wicket,batter,
bowler,commentary,scoreAfter,createdAt} — rich on purpose; the brief under-specifies
shapes, extra correct fields cannot fail a test, missing ones can.

## 7. WebSocket protocol
WS /ws?matchId=demo&since=<seq>
- On connect: server replays every stored ball with seq > since, ascending, as
  {type:"ball", ...ballView}, then {type:"caught_up", seq}, then live balls.
- Replay/live race: client is added to the room in "replaying" state; live balls
  arriving during replay are buffered per-connection and flushed after replay,
  deduplicated by seq. Order is guaranteed, gaps are impossible, duplicates are
  dropped client-side by seq check as a second line of defence.
- Other message types: {type:"score", matchView} on innings events,
  {type:"leaderboard"} nudge after scoring, {type:"chat", message},
  {type:"prediction_result", ...} to the predicting user only.
- Heartbeat ping/pong 25s; dead connections terminated. maxPayload 16 KB.
  Read-only socket: clients cannot send game actions over WS; writes go through
  REST where auth, validation, and rate limits already live.

## 8. Simulator + scoring engine
- Pure scoring engine: applyBall(state, outcome) → new state. No I/O, no Date,
  no Math.random inside. Outcome distribution (dot/1/2/3/4/6/wicket/wide/no-ball)
  from a seedable RNG — deterministic in tests, lively in production.
- Legal-ball accounting: wides/no-balls add runs, do not advance the over.
  Over ends at 6 legal balls; innings at 20 overs or 10 wickets; chase ends at
  target; innings break state, then next match loops. seq never resets.
- Single-writer: only the simulator (and admin inject, through the same queue)
  writes balls. A promise-chain mutex serializes ticks so a slow DB write can
  never overlap the next ball. Tick = 3s, drift-corrected against wall clock.
- Restart recovery: on boot, read match + max seq from DB, resume. A Render
  restart loses zero balls and zero score state.

## 9. Predictions: locking and scoring
- Prediction targets the next over. Server accepts only while current over <
  target over; at first legal ball of the target over, status → locked.
  The check is server time/state, never client clock.
- At over end, scoring service computes runs in that over from stored balls
  (source of truth, not a cached counter), sets points 10/3/0, flips status to
  scored with a conditional update (status != scored) and $inc user.totalPoints
  in the same guarded step — re-running scoring is idempotent, points cannot
  double even if the job runs twice or the process restarts mid-scoring.
- Leaderboard reads user.totalPoints (indexed sort), movement computed against
  previous snapshot kept in memory + persisted per scoring round.

## 10. Chat: rate limit + moderation
- Sliding window 5 msgs/10s per user, server-side, 429 + Retry-After.
- Moderation pipeline: normalize (case, leetspeak, repeated chars) → lexicon +
  pattern rules → optional LLM classifier only for borderline text. Block = 422
  with reason; message is never stored or broadcast. Borderline-allowed text is
  stored; moderation decisions logged for the walkthrough story.
- Text capped 280 chars, HTML-escaped on render (React default), no links rendered.

## 11. AI gateway
- Commentary: template line generated synchronously from ball data (instant, free,
  always correct) → attached to ball before publish. LLM enrichment runs async
  only for wickets/boundaries/milestones, under a daily quota counter in DB;
  enriched line replaces template via a {type:"commentary_update"} message.
  Feed latency is therefore independent of AI latency and AI outages.
- Ask: intent + entity extraction → aggregate queries over stored balls/match →
  answer composed from retrieved numbers; LLM only phrases, never computes.
  Numeric guardrail: every number in the LLM output must exist in the retrieved
  facts, else fall back to the templated answer. Unanswerable → grounded:false.
- Provider interface with timeout 2.5s, circuit breaker (5 failures → open 60s),
  Groq primary, Gemini fallback, template floor. Keys only in env, never in repo.

## 12. Security
- Helmet headers, CORS same-origin + explicit allowlist, JSON body limit 32 KB.
- Zod validation on every input; unknown fields stripped; email normalized.
- bcrypt cost 12; JWT HS256, 7-day expiry, secret ≥32 chars from env;
  admin routes re-check role in DB (token role alone is not trusted).
- Auth endpoints rate-limited (10/min/IP); generic login errors; no password
  or hash ever serialized; seed accounts created from env, idempotent.
- Mongo injection: no raw user objects into queries; all filters built from
  validated primitives. Secrets only in Render env; .env.example has names only.
- Dependency hygiene: lockfile committed, npm audit in CI, Node LTS pinned.

## 13. Capacity (checked numbers)
- Balls: 20/min, 28,800/day; retained 5,000 ≈ 2 MB with indexes. Atlas M0 fine.
- WS fan-out: ~600 B/ball × 20/min × 50 clients ≈ 36 MB/hour during their test;
  Render free bandwidth 5 GB/month — test bursts are fine, always-on audience is
  the documented free-tier ceiling, not a code problem.
- One Node process on 0.1 CPU/512 MB: fan-out is I/O-bound string sends;
  JSON serialized once per ball, same buffer to every socket.
- DB ops: 1 write + occasional reads per ball; far under Atlas 100 ops/sec.

## 14. Failure modes
- Render sleep: keep-alive ping 10 min; if it sleeps anyway, first request wakes
  in ~1 min and simulator resumes from DB state — degraded, never corrupted.
- DB unreachable: simulator pauses (no publish without persist), health stays ok,
  API returns 503 with error shape; auto-resume on reconnect.
- LLM down/quota: templates + rule answers; zero user-visible failure.
- Duplicate prediction race: unique index converts race into a clean 409.
- Clock drift on lock: server state decides, client countdown is display only.

## 15. Scale-out path (documented, G1)
Two instances need: Redis pub/sub for hub fan-out (publish ball once, each
instance forwards to its sockets), simulator leader election (only leader ticks;
Redis lock with TTL), shared rate-limit store, sticky sessions not required
because replay is DB-backed. Code seams already exist: hub.publish(),
rateLimit store interface, simulator start/stop. Not shipped on one free
instance because it cannot be verified there — stated honestly in README.

## 16. Testing strategy
- Unit: scoring engine (extras, wickets, chase, innings end), moderation
  normalization, template commentary, bucket scoring.
- Contract: supertest against every endpoint incl. 401/403/409/422/423/429 paths.
- WS integration: connect with since, assert replay order + no gap + no dup;
  kill socket mid-over, reconnect, assert exact missed set.
- Load: script opens 50 WS clients, measures per-ball delivery latency,
  reports p50/p95/max; pass = p95 < 1s on the live link.
- CI: GitHub Actions runs unit + contract on every push.

## 17. Deployment
GitHub → Render web service (build: client build + server install; start: node
server). Env: MONGODB_URI, JWT_SECRET, GROQ_API_KEY, GEMINI_API_KEY,
ADMIN_EMAIL/PASSWORD, FAN_EMAIL/PASSWORD, PORT. Keep-alive: UptimeRobot free
monitor on /api/health every 10 min. Rollback: Render previous deploy button;
DB is backward-compatible by design (additive fields only during the window).
