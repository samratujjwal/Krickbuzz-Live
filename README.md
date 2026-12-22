# Krikbuzz Live

A real-time cricket match centre built for the AccioJob India AI Open (Round 2,
Full Stack Developer, Build level). A self-built simulator bowls a ball every
3 seconds into three always-live matches (`MATCH_COUNT=3`; the first is the
`demo` match): fictional T20 teams, two innings, chase, short break, then the
next match loops forever while each match's ball sequence number keeps
increasing. Fans switch between the three live matches, follow the scorebug
and ball-by-ball feed live, check the tournament points table and recent
results, predict the next over, climb a leaderboard, chat under moderation,
and ask the match questions that are answered only from stored data. With
`MATCH_COUNT=1` (the default) only the demo match runs, exactly as the
original single-match version behaved.

The guest view is the product: the match is live before login. Sign-in is
asked only at the moment of an action — predict, chat, or ask.

## Features mapped to the brief

| ID | Requirement | What is built |
|---|---|---|
| M1 | Auth and roles | Email/password signup and login, JWT (7-day expiry), bcrypt password hashing, `fan` and `admin` roles enforced server-side on every protected route. Admin sees simulate controls; fans get 403. |
| M2 | Live feed and data | Every delivery is stored with a per-match sequence number (`seq`) that never resets across match loops. Score, wickets, overs (legal balls only, wides/no-balls handled), run rate, projection/target are derived from stored balls. |
| M3 | Realtime | Native WebSocket hub at `/ws?matchId=<id>&since=<seq>` with per-match rooms. A reconnecting client sends its last `seq` and receives every missed ball in order before live balls; live balls arriving during replay are buffered and deduplicated by `seq`. A test fans one ball out to 50 clients inside 1 second. |
| M4 | Predictions and leaderboard | Predict the next over's run bucket (`0-5`, `6-10`, `11+`) before it starts; locking is decided by server state. One prediction per fan per over, enforced by a database unique index. Scoring at over end: 10 points exact bucket, 3 adjacent, 0 otherwise, idempotent so points cannot double. Live leaderboard with rank movement. |
| M5 | Fan chat | Realtime per-match chat over the same socket, guests can read. Rate limit 5 messages per 10 seconds per user (HTTP 429 with `Retry-After`). Moderation runs before storage: abusive text is blocked with HTTP 422 and never stored or broadcast. |
| M6 | AI features | One-line template commentary generated instantly from ball data for every delivery, so the feed never waits on an LLM. With a Groq or Gemini key set, big moments (wickets, boundaries, team milestones) are enriched asynchronously under a daily quota and pushed as `commentary_update`. "Ask the match" computes answers from stored balls; an LLM may only rephrase, and any answer containing a number that is not in the retrieved facts is discarded. Unanswerable questions get a plain refusal (`grounded: false`), never an invented number. |
| M7 | Product quality | Mobile-first responsive UI (scorebug + predict, feed, leaderboard/ask/chat rail on desktop), loading skeletons, empty and error states, reconnecting indicator, 48px tap targets, visible keyboard focus, `aria-live` announcements for wickets and over completion only, reduced-motion support. |

Good-to-have G1 (Redis pub/sub across two instances) is shipped and locally
proven with two instances: with `REDIS_URL` set, ball/chat/leaderboard/
commentary fan-out, simulator leader election, shared rate limits, and the
leaderboard cache run through Redis; without it, the app behaves exactly as
the single-instance version. The proof script (`npm run two-instance`, see
Tests) boots two real server processes sharing Redis and MongoDB and passed
14/14 checks in three consecutive runs: a ball published by leader instance A
reached a WebSocket client on follower instance B in 18-24 ms (bound: 1 s);
after the leader was killed with SIGKILL the follower took over ticking in
9.28-12.70 s (bound: leader TTL 10 s + heartbeat 3 s); the shared chat limit
held when split 3+2 across the two instances and then returned 429 on both
sides; and the ball sequence stayed contiguous with no duplicates or gaps.
Honest limits of that proof: it ran against a local Redis (a managed Redis
such as Upstash over `rediss://` is untested in the proof script), at
`MATCH_COUNT=1`, graceful-shutdown leader release was not measured, and at
boot an instance briefly logs as follower before winning leadership (about
3 s). The live free deployment runs one instance, so Redis is an optional
scale layer, not a runtime dependency. Multi-match is shipped too: up to 3
live matches with isolated rooms and sequences, a match switcher UI, a
permanent tournament-results store, and a points table with net run rate.
G2 (AI innings summary) and the named bonuses (push notifications, offline
PWA, voice ask) are not built.

## Stack

- Frontend: React + Vite, plain CSS with design tokens, self-hosted Barlow /
  Barlow Condensed typography (font files in `client/public/fonts`, no
  external font requests), tabular numbers so the score never jitters.
- Backend: Node.js (ESM) + Express, native `ws` WebSocket hub on the exact
  contract path `/ws`.
- Database: MongoDB (Atlas M0 in production) via Mongoose. Unique indexes
  carry correctness: `(matchId, seq)` for balls and
  `(userId, matchId, matchNumber, innings, over)` for predictions.
- Auth: JWT (HS256) + bcrypt. Validation: Zod at every input boundary.
- AI: Groq primary, Gemini fallback, behind one gateway with timeout,
  circuit breaker, and a persisted daily quota. Template/rule mode is the
  always-available floor at zero cost.
- Hosting: one Render free web service serving API, WebSocket, and the built
  frontend from the same origin. No CORS surface, one URL to keep awake.

JavaScript rather than TypeScript, and no Tailwind or Next.js, were deliberate
choices: the author's stack, a six-day clock, and runtime validation where it
matters against an external test contract.

## Run locally

```bash
npm install
npm run build
npm start
```

Open http://localhost:4000 — the demo match is already live.

For frontend development with hot reload, run `npm start` in one terminal
and `npx vite --config client/vite.config.js` in another, then open
http://localhost:5173.

## Environment

Copy `.env.example` to `.env` and fill in values. If `MONGODB_URI` is empty
in development, an in-memory MongoDB starts automatically so the app runs
with zero setup; data resets on restart. Production refuses to boot without
`MONGODB_URI` and `JWT_SECRET`.

| Variable | Required | Purpose |
|---|---|---|
| `PORT` | No (default 4000) | HTTP/WebSocket port. Render injects its own. |
| `NODE_ENV` | Production: `production` | Enables production boot checks. |
| `MONGODB_URI` | Production: yes | Atlas connection string, database name included, e.g. `...mongodb.net/krikbuzz`. |
| `JWT_SECRET` | Production: yes | Long random secret for signing tokens. |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | No | Seeded admin account (defaults below). Change before deploying. |
| `FAN_EMAIL` / `FAN_PASSWORD` | No | Seeded demo fan account (defaults below). |
| `BALL_INTERVAL_MS` | No (default 3000) | Simulator tick. The brief requires at least one ball every 3 seconds. |
| `GROQ_API_KEY` | No | Enables LLM commentary enrichment and Ask rephrasing. |
| `GEMINI_API_KEY` | No | Fallback LLM provider if Groq is absent or failing. |
| `GROQ_MODEL` / `GEMINI_MODEL` | No | Model overrides. Defaults: `llama-3.1-8b-instant`, `gemini-2.0-flash`. |
| `AI_DAILY_CAP` | No (default 300) | Hard daily cap on LLM calls, counted in MongoDB. |
| `MATCH_COUNT` | No (default 1) | Live matches to run (1-3). Set `3` for the full three-match centre with switcher and points table; default 1 preserves the demo-only behaviour. |
| `REDIS_URL` | No | Enables Redis pub/sub fan-out, leader election, shared rate limits, and leaderboard cache. Use a `rediss://` URL for managed Redis such as Upstash. Unset = single-instance in-memory behaviour. |
| `LEADER_TTL_MS` | No (default 10000) | Redis leader-lock TTL; takeover after a leader crash happens within this window. |
| `LEADER_HEARTBEAT_MS` | No (default 3000) | Leader-lock renewal interval; must be smaller than `LEADER_TTL_MS`. |
| `TOURNAMENT_ENABLED` | No (default false) | Tournament layer flag; the permanent results store itself is always on. |

Secrets live only in `.env` locally and in the host's environment settings in
production. `.env` is gitignored; never commit it.

## Test logins

Seeded automatically on boot (idempotent):

- Admin: `admin@krikbuzz.live` / `admin12345`
- Fan: `fan@krikbuzz.live` / `fan12345`

Override both through environment variables before deploying anywhere public,
and keep the README values in sync with whatever the live link actually uses.

## Tests

```bash
npm test
```

264 tests across 20 files with Redis available (249 passed, 15 skipped
without it; Vitest + Supertest), run sequentially because suites share one
test database. Beyond the core list below, suites cover config validation,
Redis, pub/sub fan-out, leader election, shared rate limits, leaderboard
cache, the match registry, the multi-match simulator, the tournament
results store, the points table, and the switcher/table client logic.

Two-instance proof (G1), against a local Redis:

```bash
npm run two-instance
```

This boots two real server processes sharing Redis and MongoDB and checks
cross-instance fan-out, leader crash takeover, the shared chat limit, and
sequence contiguity. Latest result: 14/14 PASS in three consecutive runs;
fan-out 18-24 ms (bound 1 s), SIGKILL takeover 9.28-12.70 s (bound TTL 10 s
+ heartbeat 3 s). Managed Redis (`rediss://`, e.g. Upstash) is untested in
this script, and the proof runs at `MATCH_COUNT=1`.

- Scoring engine: legal-ball overs, extras, wickets, chase end (4)
- API contract: health exact shape, signup/login/duplicate, sequenced balls,
  admin-only simulate (4)
- Realtime: replay order then live, 50-client fan-out within 1 second (2)
- Realtime edge: unknown match closes 4404, snapshot on fresh connect,
  reconnect receives exactly the missed balls (3)
- Predictions: locking, duplicate 409, exact/adjacent/far scoring,
  idempotency, leaderboard (5)
- Chat: history, moderation 422 with message absent from storage,
  rate limit 429 (5)
- Ask: grounded answers with correct numbers, refusals, auth/validation (6)
- AI: numeric guardrail, keyless commentary floor, admin pause/resume (5)

Tests use an isolated database: `TEST_MONGODB_URI` if set (use a separate
database name such as `krikbuzz-test`, tests clear collections), otherwise an
in-memory MongoDB. They never touch the real match data.

## Deploy (Render free + Atlas M0, zero budget)

A `render.yaml` blueprint is in the repo root; the author deploys himself,
either from the blueprint or manually with the same settings.

1. MongoDB Atlas: create an M0 cluster, a database user, and under Network
   Access allow `0.0.0.0/0` (Render free has no fixed outbound IP). Copy the
   connection string with the database name, e.g. `.../krikbuzz`.
2. Render, blueprint route: New Blueprint Instance from the public GitHub
   repo; Render reads `render.yaml` (free web service, build
   `npm install && npm run build`, start `npm start`, health check
   `/api/health`, `JWT_SECRET` generated) and prompts for the secret values
   marked `sync: false`.
   Manual alternative: New Web Service from the repo, free instance, same
   build/start commands, and set the environment yourself:
   `NODE_ENV=production`, `MONGODB_URI`, `JWT_SECRET` (long random value),
   `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `FAN_EMAIL`, `FAN_PASSWORD`, optionally
   `GROQ_API_KEY` / `GEMINI_API_KEY`. Do not set `PORT`; Render injects it.
   For the full Tier S experience set `MATCH_COUNT=3` and `REDIS_URL` to a
   managed Redis `rediss://` URL (e.g. Upstash free). The honest fallback is
   `MATCH_COUNT=1` with no `REDIS_URL`: one demo match, in-memory behaviour,
   everything else identical. One warning either way: if `REDIS_URL` is set
   but Redis is unreachable, a single instance deliberately stays follower
   and will not tick the simulator (it cannot prove it is the only writer),
   so only set `REDIS_URL` when the Redis behind it is actually up.
3. Keep-alive: Render free services sleep after 15 minutes without inbound
   traffic and take about a minute to wake. Point a free uptime monitor
   (e.g. UptimeRobot) at `https://<your-service>.onrender.com/api/health`
   every 10 minutes so the demo match stays live and the link answers
   immediately. Keep the monitor and the service up until at least 31 Jan.
4. Verify on the live link in an incognito window: match live without login,
   score ticking every 3 seconds, test logins work, predict/chat/ask work,
   `/api/health` returns exactly `{"status":"ok"}`.

One always-awake free service uses at most 744 instance-hours in a 31-day
month, inside Render's 750 free hours per workspace — check that no other
service in the same workspace is consuming the allowance.

## API contract

JSON everywhere. Errors: `{ "error": { "code": "...", "message": "..." } }`.
Auth: `Authorization: Bearer <jwt>`. Public reads, authenticated writes.

| Method and path | Auth | Behaviour |
|---|---|---|
| `GET /api/health` | Public | `200 {"status":"ok"}` exactly. Shallow by design. |
| `POST /api/auth/signup` `{name,email,password}` | Public | `201 {token,user}`; `409` email taken; `422` validation. |
| `POST /api/auth/login` `{email,password}` | Public | `200 {token,user}`; generic `401` on bad credentials. |
| `GET /api/auth/me` | Fan/admin | Current user. |
| `GET /api/matches` | Public | Match list, `demo` first and always present. |
| `GET /api/matches/:id` | Public | Scorebug-ready match view. |
| `GET /api/tournament/table` | Public | Points table from permanent results: played, won, lost, tied, points (2/win, 1/tie), net run rate, sorted. Empty archive returns an empty table, not an error. |
| `GET /api/tournament/results?limit=` | Public | Recent finished-match archive, newest first, limit clamped. |
| `GET /api/matches/:id/balls?since=<seq>&limit=` | Public | Balls with `seq > since`, ascending; no `since` returns the latest 50. |
| `POST /api/matches/:id/predictions` `{innings,over,bucket}` | Fan/admin | `201`; `409` duplicate; `423` locked or wrong over; `422` invalid bucket. |
| `GET /api/matches/:id/predictions/me` | Fan/admin | My current/active/last prediction, points, rank. |
| `GET /api/matches/:id/leaderboard` | Public | Top 50 with movement; `me` filled when a token is sent. |
| `GET /api/matches/:id/chat?limit=` | Public | Latest messages, ascending. |
| `POST /api/matches/:id/chat` `{text}` | Fan/admin | `201`; `422` moderation blocked; `429` rate limit with `Retry-After`. |
| `POST /api/matches/:id/ask` `{question}` | Fan/admin | `200 {answer, grounded, basedOn}`; refusal is `200` with `grounded:false`. |
| `POST /api/matches/:id/simulate` `{action}` | Admin | `action`: `ball` (default), `pause`, `resume`. Fans get `403`. |
| `WS /ws?matchId=<id>&since=<seq>` | Public read | Replay then live. Message types: `ball` (with integer `seq`), `snapshot`, `caught_up`, `chat`, `leaderboard`, `prediction_scored`, `commentary_update`, `error`. Unknown match closes with code `4404`. The socket is read-only; writes go through REST. |

## AI usage log

AI assistance was used for planning, UI/UX design boards, architecture,
code drafting, and test drafting, organised as an orchestrated team of
worker agents (code, test, and an independent verifier) directed by the
author. Every module was reviewed, run in a sandbox, then run again on the
author's own laptop, and explained back aloud by the author daily before
being committed. The author owns the repository, accounts, deployment, and
final submission, and can explain every line.

## Known limits

- The live deployment is a single free instance. The two-instance layer
  (Redis pub/sub fan-out, simulator leader election, shared rate limits,
  leaderboard cache) is shipped behind `REDIS_URL` and locally proven with
  two real instances (`npm run two-instance`, 14/14 PASS x3), but the free
  tier runs one instance, so it is not exercised live, and managed Redis
  (`rediss://`) is untested in the proof script.
- If `REDIS_URL` is set but Redis is down, an instance stays follower by
  design and does not tick; unset `REDIS_URL` for the single-instance
  fallback instead of pointing at a dead Redis.
- Ball retention is pruned to roughly the last 5,000 balls per match so a
  24/7 simulator (28,800 balls/day) cannot fill Atlas M0 storage. A client
  reconnecting beyond the retained window receives a snapshot and refetches
  the latest balls instead of a gapped partial replay.
- Without LLM keys, commentary is template-only and Ask answers are
  rule-composed. That is the intended zero-budget floor, not a failure mode.
- Chat history reads are bounded (latest 100 max) but old chat documents are
  not yet pruned; the leaderboard ranks all registered users including the
  seeded accounts.
- Free-tier hosting is the ceiling: if the keep-alive ping stops, the first
  request after sleep takes about a minute while the service wakes; match
  state resumes from MongoDB with no balls lost.
