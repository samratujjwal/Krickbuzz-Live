# Krikbuzz Live — Technical Architecture

A real-time cricket match centre with a self-built ball simulator, built solo for
the AccioJob India AI Open (Round 2, Full Stack Developer, Build level).
Constraints that shaped every decision: zero budget, six days, one always-live
demo match (`demo`, a ball at least every 3 seconds, looping forever;
3 live matches via `MATCH_COUNT=3`, with a switcher UI, permanent results
store, and points table; default 1 keeps demo-only behaviour; Tier A adds an
innings summary, Hindi commentary, player profiles, voice Ask, reactions, a
captain pick, and a client-canvas share card), a live
link that must stay up until 31 Jan, and an external test contract that connects
50 WebSocket clients and expects every ball within 1 second.

## 1. Architecture style: modular monolith, one deployable

One Node process serves the REST API, the WebSocket hub, the ball simulator, the
AI layer, and the built React frontend from the same origin.

Why not microservices: one developer, six days, and the free tier offers exactly
one always-awake service. Module boundaries are explicit (engine, realtime, ai,
routes, services), so extracting a module later is a deployment change, not a
rewrite. Same-origin serving also removes CORS and mixed-content failure modes
from the live link.

## 2. System diagram

```
                        ┌─────────────────────────────────────────────┐
                        │            One Node process                 │
  Browser (React)       │                                             │
  ┌──────────┐  HTTPS   │  Express API ── routes/ ── services/        │
  │ Scorebug │◄────────►│       │              │                      │
  │ Feed EN/HI│  REST   │       │              ▼                      │
  │ Predict  │          │       │         models.js (Mongoose)        │
  │ Captain  │  WSS     │       ▼              │                      │
  │ React    │◄────────►│  realtime/hub.js     │                      │
  │ Chat/Ask │  /ws     │  (rooms, replay)     │                      │
  │ Players  │          │       ▲              ▼                      │
  │ SharePNG │          │       │ publish   MongoDB Atlas M0          │
  └──────────┘          │  engine/simulator.js ── persist ball first  │
   canvas 1080x1080     │       │  └─ innings end: summary + player   │
   Web Share/download   │       │     stats refresh + captain bonus   │
                        │  ai/ gateway ──► Groq / Gemini (optional)   │
                        └─────────────────────────────────────────────┘
  Keep-alive ping ──► GET /api/health every 10 minutes (free-tier wakefulness)
```

Ball flow: simulator tick (3s) → scoring engine (pure function) → persist ball
in MongoDB with its sequence number → publish to the WebSocket hub → fan-out to
the match room → clients apply balls in `seq` order.

With `REDIS_URL` set, a second instance of the same process joins through
Redis: hub messages fan out over pub/sub, exactly one instance holds the
leader lock and ticks the simulator, rate limits are shared, and the
leaderboard reads a Redis sorted-set cache. Without `REDIS_URL` none of that
exists and the single process above is the whole system.

**Persist-before-publish is the core invariant.** A ball a client has seen is
always recoverable from the database by `seq`. Nothing is published that is not
stored first. This is what makes reconnect replay correct instead of hopeful.

## 3. Stack decisions

- **JavaScript ESM, not TypeScript.** Author's stack on a six-day clock; Zod
  runtime validation at every request boundary gives the safety that matters
  for an external test contract.
- **Express + native `ws`.** The contract path is `/ws`; Socket.IO speaks its
  own protocol on its own path and would fail their client.
- **MongoDB Atlas M0 + Mongoose.** The simulator writes 28,800 balls a day,
  forever, so the database never sleeps. Atlas M0 has no compute-hour cap
  (a scale-to-zero Postgres free tier would exhaust its monthly compute hours
  before 31 Jan). Unique indexes give sequence integrity and
  one-prediction-per-over enforcement for free.
- **React + Vite, plain CSS with design tokens.** No UI library; the visual
  language is a broadcast scorebug, not a generic dashboard. Barlow / Barlow
  Condensed fonts are self-hosted from `client/public/fonts`, so the page
  makes no external font requests and the CSP can stay `font-src 'self'`.
- **JWT (HS256) + bcrypt.** Roles (`fan`, `admin`) are enforced server-side on
  every protected route; admin actions never trust the client.
- **AI behind one gateway, template floor underneath.** Groq primary, Gemini
  fallback, both optional. With no API keys the app runs fully at zero cost.
- **One free web service + external keep-alive ping** to `/api/health`, so the
  demo match never sleeps during judging.

## 4. Code structure (as built)

```
server/src/
  index.js            boot: config → DB → index sync → seed → simulator → listen
  app.js              Express app, route mounting, static frontend, error handler
  config.js           env parsing; production refuses to boot without MONGODB_URI + JWT_SECRET
  db.js               Mongoose connection (in-memory Mongo fallback in dev only)
  models.js           User, Match, Ball, Prediction, ChatMessage, Counter, AiQuota,
                      MatchResult, InningsSummary, PlayerStats, CaptainPick
  hindi.js            Devanagari commentary/summary templates, closed-vocabulary guardrail
  redis.js            optional Redis client; unset REDIS_URL = in-memory behaviour
  rate-limit.js       sliding-window limiter, shared via Redis when configured
  seed.js             idempotent fan/admin seed users from env
  views.js            API response shaping (ball/match/user views)
  middleware/auth.js  requireAuth, optionalAuth, requireRole
  engine/
    scoring.js        pure scoring engine: legal balls, overs, strike, innings
    simulator.js      tick loop, pause/resume, persist-before-publish, loop reset
    match-registry.js live-match registry (3 at MATCH_COUNT=3), isolated rooms/sequences
    leader.js         Redis leader election: one simulator writer across instances
    teams.js          fictional squads (66 players across 6 teams)
  realtime/hub.js     WS rooms, snapshot, replay-then-live, fan-out, heartbeat
  realtime/fanout.js  Redis pub/sub fan-out with exactly-once delivery
  services/predictions.js  locking checks, idempotent scoring, leaderboard
  services/leaderboard-cache.js  Redis sorted-set cache, Mongo fallback
  services/tournament-results.js permanent result per finished match
  services/innings-summary.js  G2 three highlights from stored balls, guarded LLM phrasing
  services/player-stats.js     aggregation over stored balls into the playerStats cache
  services/captain.js          captain pick, innings-1-over-5 lock, match-end bonus
  services/reactions.js        per-over reaction counts (Redis hash or memory), throttled broadcast
  ai/
    gateway.js        provider calls, timeout, circuit breaker, quota, guardrail
    commentary.js     big-moment detection, async enrichment, broadcast update
    ask.js            grounded answers from stored balls, refusal logic
    moderation.js     local lexicon moderation (422 before storage)
  routes/             auth, matches (incl. summary), predictions, chat, ask,
                      tournament, players, reactions, captain
client/src/
  App.jsx             page composition, socket lifecycle, seq tracking, reconnect,
                      EN/HI language toggle (persisted), captain state
  components/         PredictCard (incl. captain picker), Leaderboard, ChatPanel,
                      AskPanel (voice via Web Speech API), AdminControls,
                      LoginSheet, MatchSwitcher, PointsTable,
                      InningsSummaryCard, PlayerProfileSheet, TopPlayersCard,
                      ReactionBar, ShareCardButton
  share-card.js       client canvas scorecard model + 1080x1080 PNG rendering
  styles.css          token-based CSS, mobile-first, reduced-motion support
scripts/              contract-check, load-test, two-instance-check (G1 proof)
tests/                597 tests across 33 files with Redis (581 passed,
                      16 skipped without): core suites plus config, redis,
                      fanout, leader, rate-limit, leaderboard-cache,
                      match-registry, multi-match-simulator, tournament-results,
                      points-table, client-s12, innings-summary, hindi,
                      player-stats, players-api, reactions, captain,
                      client summary/hindi/players/voice/reactions/share-card
```

## 5. Data model

- **users** — name, email (unique), password hash, role `fan|admin`,
  `totalPoints` (denormalised, updated with atomic `$inc` when a prediction
  scores, so the leaderboard is an indexed sort, not an aggregation).
- **matches** — `_id` is `"demo"` for the always-live match; teams, status,
  current innings state (runs, wickets, legal balls, target), `matchNumber`
  (increments each time the demo loops), `currentSeq`.
- **balls** — matchId, matchNumber, innings, over, ball-in-over, runs, extras,
  wicket, legal-ball flag, batter, bowler, English commentary + source,
  Hindi commentary (`commentaryHi`) + source, score after the ball, timestamp.
  Unique index `(matchId, seq)`; index `(matchId, innings, over)`
  for prediction locking and Ask aggregates.
- **predictions** — userId, matchId, matchNumber, innings, over, bucket
  (`0-5 | 6-10 | 11+`), status, points. Unique index
  `(userId, matchId, matchNumber, innings, over)` — one prediction per fan per
  over, enforced by the database, and safe across demo loops because
  `matchNumber` is part of the key.
- **chatMessages** — matchId, userId, text, timestamp; index
  `(matchId, createdAt)` for history reads.
- **counters** — atomic sequence allocation (`findOneAndUpdate` with `$inc`),
  so `seq` is strictly increasing per match and never resets when the demo
  loops.
- **aiQuota** — one document per day (`_id` = date), call count claimed
  atomically under the daily cap before any provider call.
- **matchResults** — one permanent document per finished match (teams, both
  innings, winner, margin, result text), written idempotently keyed by
  matchId+matchNumber; the points table (played/won/lost/tied, 2 points per
  win, 1 per tie, simplified net run rate) is derived from these, so it
  survives ball pruning.
- **inningsSummaries** — one document per innings end: matchId, matchNumber,
  innings, teamCode, score line, exactly three highlights
  (`top_scorer`, `best_bowler`, `turning_point`, each with its fact set),
  three Hindi highlights, topScorer, bestBowler, turningPointOver, and
  `source: template|llm`. Unique index `(matchId, matchNumber, innings)`, so
  regeneration is idempotent; no TTL.
- **playerStats** — one document per registered player (name unique):
  team, matches, innings batted/bowled, batting aggregate (runs, balls faced,
  fours, sixes, dismissals, not-outs, strike rate, average, highest score),
  bowling aggregate (wickets, legal balls, overs, runs conceded, economy,
  average, strike rate), recent form entries, `sourceBallCount` and
  `refreshedAt`. It is a cache: a pure aggregation over stored balls rebuilds
  it, refreshed at innings end and self-healed on read when the ball count
  has moved. Because it aggregates retained balls, pruned history drops out.
- **captainPicks** — userId, matchId, matchNumber, IST day key, player,
  teamCode, `status: open|scored`, and at scoring time captainRuns,
  captainWickets, bonusPoints, scoredAt. Unique index
  `(userId, matchId, matchNumber)` — one captain per fan per match.
- **reactions** — deliberately not a Mongo collection. Counts are per-over
  aggregates keyed by match/matchNumber/innings/over in a Redis hash (7-day
  TTL) when Redis is configured, else an in-memory map. They are ephemeral
  fan signal, not record data, so they never touch the database write path.

Ball retention: the simulator writes ~28,800 balls/day against a 512 MB free
cluster, so every 100 balls the simulator prunes to roughly the last 5,000
balls per match (about 2 MB with indexes) while innings/match aggregates on
the match document are retained forever. The scoreboard is always derivable
from stored state, never from client memory. A client reconnecting beyond
the retained window receives a snapshot and refetches the latest balls over
REST instead of a gapped partial replay.

## 6. API contract

| Endpoint | Auth | Notes |
|---|---|---|
| `GET /api/health` | – | `{"status":"ok"}`, deliberately plain; also the keep-alive target |
| `POST /api/auth/signup` | – | `{email, password, name}` → token + user; 409 email taken, 422 validation |
| `POST /api/auth/login` | – | `{email, password}` → `{"token", "user"}` |
| `GET /api/auth/me` | Bearer | current user incl. totalPoints |
| `GET /api/matches` | – | match list with live summary |
| `GET /api/matches/:id` | – | one match, full score state |
| `GET /api/tournament/table` | – | points table derived from matchResults; empty archive = empty table |
| `GET /api/tournament/results?limit=` | – | recent finished matches, newest first, limit clamped |
| `GET /api/matches/:id/balls?since=<seq>` | – | `{"balls":[...]}` in seq order, each with English + Hindi commentary |
| `GET /api/matches/:id/summary` | – | latest innings summary + per-innings list; empty state 200 with `summary: null` |
| `GET /api/players?limit=` | – | top scorers + top wicket-takers, limit clamped 1-50 |
| `GET /api/players/:name` | – | player profile + form; 404 unknown, 422 invalid name |
| `GET /api/matches/:id/captain` | optional | captain state, squads, lock; personalised when signed in |
| `POST /api/matches/:id/captain` | Bearer | pick/change captain; 201/200, 422 not in squads, 423 locked from innings 1 over 5 |
| `GET /api/matches/:id/reactions` | – | current per-over counts for the four kinds |
| `POST /api/matches/:id/reactions` | Bearer | `{kind}` clap/fire/shock/heart; 422 invalid kind, 429 past 10/10s |
| `POST /api/matches/:id/predictions` | Bearer | `{innings, over, bucket}`; 201 created, 409 duplicate, 423 over already started |
| `GET /api/matches/:id/predictions/me` | Bearer | caller's predictions, points, rank, captain pick + lock state |
| `GET /api/matches/:id/leaderboard` | optional | ranked rows with movement; `me` block when signed in |
| `GET /api/matches/:id/chat` | – | recent history, guests can read |
| `POST /api/matches/:id/chat` | Bearer | 201; 422 moderation block; 429 rate limit with `Retry-After` |
| `POST /api/matches/:id/ask` | Bearer | `{question}` → `{"answer", "grounded", "basedOn"}` |
| `POST /api/matches/:id/simulate` | admin | `{action: "ball" \| "pause" \| "resume"}` |
| `WS /ws?matchId=<id>&since=<seq>` | – | see realtime protocol below |

Where the brief did not specify a response shape, responses carry rich objects
with the obvious fields plus extras, so a strict client finds what it expects.

## 7. Realtime protocol and reconnect replay

On connect the client sends its last seen `seq` (`since`). The hub:

1. With a valid `since`, replays every stored ball with `seq > since`, in
   ascending order, from MongoDB.
2. Buffers live balls that arrive during replay per connection, then flushes
   them sorted and deduplicated by `seq > lastSent`. The buffer-to-ready
   transition is synchronous, so no live ball can interleave between the
   flush and `caught_up`.
3. Sends `caught_up`, then streams live messages.
4. Without `since`, with an invalid `since`, with `since` ahead of the server
   (database reset), or when missed balls were already pruned, sends a
   `snapshot` of current match state instead, then live balls. A partial
   gapped replay is never sent.

Heartbeat ping terminates dead sockets, inbound payload is capped at 16 KB,
and a client with more than 1 MB buffered is terminated so one slow consumer
cannot grow server memory during fan-out. Payloads are serialized once per
ball and the same string goes to every socket in the room. The socket is
read-only: all writes go through REST, where auth, validation, moderation,
and rate limits already live.

Message types: `snapshot`, `ball` (always with integer `seq`), `caught_up`,
`chat`, `prediction_scored`, `leaderboard`, `commentary_update`,
`innings_summary` (at generation), `reactions` (per-over counts, throttled
to one broadcast per second per match), `captain_bonus` (at match-end
scoring), `error`.
Unknown match IDs are closed with code 4404. The client tracks `lastSeq`,
ignores duplicates, and on reconnect resends it — so a dropped connection
resumes with no gaps and no repeats. A test connects 50 clients and asserts
every client receives a ball within 1 second, matching the judging test.

## 8. Predictions and leaderboard

Fans predict the next over's run bucket before it starts. Locking is checked
server-side against stored balls — including wides and no-balls, so predicting
an over that has technically started with an extra is rejected with 423. The
unique index converts duplicate races into a clean 409. Scoring is idempotent:
a conditional status transition (`open → scored`) gates the points `$inc`, so
re-running scoring can never double-pay. Exact bucket = 10 points, adjacent =
3, otherwise 0. Leaderboard movement is computed against the previous ranking
snapshot and broadcast live after each scored over.

**Captain pick** sits beside predictions, not inside over scoring. A fan picks
one captain per match (either squad), changeable until innings 1 over 5
starts; after that the server locks it and further picks return 423. At match
end the bonus is computed from stored balls — captain's runs + 20 x captain's
wickets — and paid once through the same conditional `open → scored`
transition, then broadcast as `captain_bonus` with leaderboard badges. It is
deliberately not a per-over multiplier: one auditable match-end award keeps
prediction scoring and its idempotency proof untouched.

**Reactions** are the lightest write in the system: four fixed kinds, auth
required, the shared sliding-window limiter at 10 per 10 seconds (Redis-shared
when configured), counts aggregated per over and broadcast throttled at 1/s.
Guests tapping a reaction get the login sheet, same action-moment auth rule
as predict/chat/ask.

## 9. Fan chat

Realtime per match over the same socket. Rate limit 5 messages per 10 seconds
per user (sliding window, server-side, 429 with `Retry-After`). Moderation
runs **before storage**: abusive text returns 422 and never reaches the
database or other fans. Guests can read; posting requires login.

## 10. AI layer: judgment over volume

A ball every 3 seconds is 28,800 balls a day; no free LLM quota survives a
call per ball, and the feed must never wait on a model. So:

- **Commentary:** instant deterministic template lines from ball data on
  every delivery, in English and in Hindi (Devanagari); the EN/HI toggle is
  persisted client-side and falls back to English when a Hindi line is
  missing. Big moments only (wicket, four, six, team milestone) are enriched
  asynchronously by the LLM under a daily quota cap, in both languages, then
  pushed as `commentary_update`. Enrichment is fire-and-forget after publish.
- **Innings summary (G2):** at innings end, three highlights are computed
  from stored balls — top scorer, best bowler, turning-point over — and
  template-composed in English and Hindi. The LLM may only rephrase them,
  under the same cap and guardrail; generation is hooked beside the results
  write, never blocks the tick, and heals on a later tick if it fails. The
  summary is stored, served by API, and broadcast as `innings_summary`.
- **Ask the match:** answers are computed from stored ball aggregates (score,
  run rate, boundaries, top scorer, wickets, target maths). The LLM may only
  rephrase. Voice Ask adds no server AI: the browser's Web Speech API
  transcribes into the same grounded pipeline, the mic button hides when
  unsupported, and a real microphone on a real device is UNTESTED (mocked
  speech API in tests). Questions the data cannot answer
  (weather, who will win, player age) get a plain refusal with
  `grounded: false`, not a guess.
- **Moderation:** a local lexicon check before storage, not an LLM
  classifier — deterministic, free, and honest about what it misses.
- **Guardrail design, narrow claim:** LLM phrasing is a membership test.
  Every name and number in generated text must belong to the retrieved fact
  set (spelled-out numbers count as numbers); Hindi lines must additionally
  use only a closed Devanagari vocabulary, with fact names kept in Latin
  letters and number words checked against the facts. Anything outside the
  set is rejected and the template ships instead. What this cannot prove is
  attribution: swapping roles between two players already in the facts,
  misattributing a score within the set, or inventing narrative from
  in-vocabulary words can pass. The claim is therefore only "no invented
  name or number outside the facts", never an unqualified "the AI never
  invents facts". The template floor is always safe, keyless mode works
  fully, and AI never blocks the feed.
- **Gateway:** 2.5s timeout, circuit breaker (5 consecutive provider failures
  opens it for 60s), quota claimed atomically in MongoDB before calling,
  Groq → Gemini fallback, never throws. No keys = template/rule mode, fully
  functional at zero cost.

## 11. Failure modes

- **DB unreachable:** simulator does not publish what it cannot persist;
  health stays up so the platform does not kill the service.
- **LLM down or quota exhausted:** templates and rule answers; zero
  user-visible failure.
- **Client disconnect:** reconnect with last `seq`, replay fills the gap.
- **Duplicate prediction race:** unique index → 409.
- **Demo loop reset:** `matchNumber` increments, `seq` keeps increasing,
  prediction keys stay unique across loops.
- **Free-tier sleep:** keep-alive ping every 10 minutes; the simulator itself
  keeps the database active.
- **Redis configured but unreachable:** the instance cannot prove it is the
  only simulator writer, so it stays follower and does not tick. This is by
  design; the single-instance fallback is to unset `REDIS_URL`, not to point
  it at a dead Redis.
- **Summary/stats/captain write fails at innings or match end:** the tick is
  never blocked; summary generation retries on a later tick, player stats
  self-heal on read when `sourceBallCount` is stale, and captain scoring
  re-runs idempotently over still-`open` picks.
- **Share card:** rendered entirely on the client canvas (1080x1080 PNG);
  Web Share API when `navigator.canShare` accepts the file, download
  fallback otherwise. The real Web Share path is UNTESTED; the download
  fallback is click-verified. No server endpoint, no stored image.

## 12. Scaling: built layer, and what breaks first at 100,000 fans

The first scaling layer is shipped, behind `REDIS_URL` (the brief's G1):
Redis pub/sub fan-out so multiple instances share match rooms with
exactly-once delivery, leader election (lock TTL 10 s, heartbeat 3 s,
`LEADER_TTL_MS` / `LEADER_HEARTBEAT_MS`) so exactly one instance ticks the
simulator, shared atomic rate limits, and a Redis sorted-set leaderboard
cache that self-heals from MongoDB. Without `REDIS_URL` every one of these
falls back to the original in-memory behaviour, so the single free instance
needs no Redis. Multi-match is likewise shipped: 3 live matches
at `MATCH_COUNT=3` (default 1) with isolated rooms and sequences, a match
switcher UI, a permanent results store, and a points table with net run rate.

This layer is locally proven with two real instances, not just unit-tested:
`npm run two-instance` boots two server processes sharing Redis and MongoDB
and passed 14/14 checks in three consecutive runs — leader A's ball reached
a WebSocket client on follower B in 18-24 ms (bound 1 s), SIGKILL crash
takeover took 9.28-12.70 s (bound TTL 10 s + heartbeat 3 s), the shared chat
limit held split 3+2 across instances then 429 on both sides, and `seq`
stayed contiguous with no duplicates or gaps. Honest limits: local Redis
only (managed `rediss://`, e.g. Upstash, untested in the proof script),
proof at `MATCH_COUNT=1`, graceful-release takeover unmeasured, and at boot
an instance logs as follower for about 3 s before winning leadership. Deploy
guidance: `MATCH_COUNT=3` plus a `rediss://` `REDIS_URL` for the full layer,
or `MATCH_COUNT=1` with no Redis as the honest single-instance fallback.

What still breaks first at 100,000 fans: per-instance socket count and
fan-out bandwidth, then the single simulator writer's database writes. The
next path is more instances behind the pub/sub layer, rooms sharded by
match, and a dedicated simulator worker. Persist-before-publish and the
`seq` contract survive all of that unchanged — they are the interface
clients depend on, not implementation details.

Tier A scaling seams, as built: reaction counts already aggregate in Redis
with throttled broadcast, so reaction write volume never reaches MongoDB;
player profiles read a cached aggregate, not a per-request ball scan, and
the refresh is a single-flight rebuild; summaries are one small document
per innings, read by indexed key; captain scoring is one bounded pass over
a match's open picks at match end; the share card costs the server nothing
(client canvas). The seams that would need work first are the player-stats
rebuild (full retained-ball aggregation — incremental per-innings deltas
are the next step) and summary/LLM phrasing under the daily cap (already
quota-bounded by design).

## 13. Testing

597 tests, 33 files with Redis (581 passed, 16 skipped without it), all
runnable keyless against an isolated test database. Core coverage:
pure scoring engine (legal balls, strike rotation, innings end), API contract
including 401/403/409/422/423/429 paths, realtime replay ordering and
50-client fan-out within 1 second, prediction locking/scoring idempotency,
chat moderation and rate limit, Ask grounded answers and refusals, numeric
guardrail, admin simulate permissions, plus config, Redis fan-out, leader
election, shared limits, leaderboard cache, match registry, multi-match
simulator, tournament results, points table, and switcher/table client
logic. Tier A coverage adds summary highlight maths, guardrail rejection of
invented names/numbers (English and closed-vocabulary Hindi), summary API
and broadcast room isolation, Hindi lines for every outcome, player stats
maths (not-outs, wides/no-balls, bowler figures) and profile API, voice Ask
render states with a mocked speech API, reaction kinds/limits/per-over
counts/broadcast throttle, captain pick/change/lock and bonus idempotency
including adversarial cases, and share-card canvas model/dimensions.
`npm test` runs everything sequentially against the shared test
database to avoid cross-file races. `npm run two-instance` is the separate
two-process G1 proof described in section 12 (14/14 PASS x3). The external
contract script last verified 17/17 at `MATCH_COUNT=3` (before the
client-only share card).

## 14. Invariants

1. **Persist before publish** — no ball is broadcast before it is stored.
2. **`seq` never resets** — allocated atomically, only increases across loops.
3. **The database enforces uniqueness** — balls by `(matchId, seq)`,
   predictions by `(userId, matchId, matchNumber, innings, over)`.
4. **Scoring is idempotent** — conditional status transition gates the
   points `$inc`; re-running scoring cannot double-pay.
5. **AI never blocks the feed** — templates are synchronous, LLM work is
   asynchronous, quota-capped, and optional.
6. **The server decides locks** — prediction locking by server match state,
   never by a client clock.
7. **The socket is read-only** — writes go through REST only.
8. **Template floor under every AI surface** — commentary, summary, and Ask
   are fully functional keyless; LLM phrasing must pass the membership
   guardrail or the template ships.
9. **One captain, one bonus** — unique index per fan per match, lock decided
   by server state, match-end bonus paid through a conditional transition.

## 15. Capacity (checked numbers, free tier)

- Balls: 20/minute, 28,800/day; retained 5,000 is roughly 2 MB. Database
  load is about one write per ball plus prediction/chat traffic, far under
  Atlas M0 limits.
- Fan-out: roughly 600 bytes per ball message x 20/minute x 50 clients is
  about 36 MB/hour during a 50-client test, inside free bandwidth.
  Serialization happens once per ball, so fan-out is I/O, not compute.
- One always-awake service uses at most 744 instance-hours in a 31-day
  month, inside Render's 750 free workspace hours if no sibling service
  shares the allowance. A 10-minute keep-alive ping prevents the
  15-minute free-tier sleep; if it sleeps anyway, the first request wakes
  it in about a minute and play resumes from MongoDB with no balls lost.

## 16. Security

Helmet headers, 32 KB JSON body limit, Zod validation with unknown fields
stripped, bcrypt cost 12, JWT HS256 with 7-day expiry, admin role re-checked
from the database record on each request, generic login errors, no raw user
objects in Mongo queries, password hashes never serialized, secrets only in
environment variables, production boot fails fast without `MONGODB_URI` and
`JWT_SECRET`.

Production hardening as built: auth POST endpoints are rate-limited
(10 attempts per minute per IP, HTTP 429 with `Retry-After`, production
only, trust proxy set so the client IP is real behind Render), CORS is
disabled in production because the frontend is same-origin (permissive only
in local development), and Helmet serves a content security policy
(`default-src 'self'`, scripts self-only, styles self + unsafe-inline,
fonts self-only — Barlow is self-hosted, no Google Fonts — connect self +
ws/wss, `object-src 'none'`, `frame-ancestors 'none'`). Oversized bodies return 413 and malformed JSON
400, never a masked 500. Deployment is described by the `render.yaml`
blueprint in the repo root, with the identical manual settings documented
in the README.

## 17. Trade-offs, stated plainly

- JavaScript over TypeScript: author's stack, six-day clock, Zod at the
  boundary.
- MongoDB over Postgres: no compute-hour cap for a 24/7 writer.
- Native `ws` over Socket.IO: the contract path is `/ws`.
- Template-first AI over LLM-every-ball: free quota cannot cover 28,800
  balls/day, and a feed that waits on a model is a feed that stalls.
- G1 (Redis pub/sub, two instances) is shipped and locally proven with two
  real instances (section 12: 14/14 PASS x3, fan-out 18-24 ms, crash
  takeover 9.28-12.70 s) but not exercised on the live link: the free tier
  runs one instance, and managed Redis (`rediss://`) is untested in the
  proof script.
- G2 (innings summary), Hindi commentary, player profiles, reactions, and
  the captain pick are shipped and suite-covered. Voice Ask is shipped with
  its real-microphone path UNTESTED on device; the share card is shipped
  with its real Web Share path UNTESTED and its download fallback
  click-verified. Push notifications and an offline PWA are not built and
  not claimed.
- Captain bonus as one match-end award (runs + 20 x wickets) over a
  per-over multiplier: simpler to audit, idempotent by the same transition
  as prediction scoring, and it cannot distort over-by-over points.
- Reactions in Redis/memory over MongoDB: ephemeral per-over counts do not
  belong on the database write path; losing them on a restart costs nothing.
- Player stats as a rebuildable cache over retained balls: profiles stay
  cheap to read, at the price of pruned history dropping out of aggregates.
- Rich response objects where the brief under-specifies shapes: extra
  correct fields do not fail strict clients; missing fields do.
