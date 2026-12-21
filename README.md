# Krikbuzz Live

A real-time cricket match centre with a self-built ball simulator, live scoreboard,
ball-by-ball feed, predictions, leaderboard, moderated fan chat, and grounded
"Ask the match" answers. Built for the AccioJob India AI Open, Round 2.

## Status

Day 1: project scaffold, authentication with fan/admin roles, scoring engine,
always-live demo simulator, health/matches/balls APIs, and a first live home page.
Day 2: WebSocket hub at /ws with per-match rooms, reconnect replay by sequence
number, live scorebug and feed over the socket, and a 50-client fan-out test.
Day 3: next-over bucket predictions with server-side locking, idempotent
scoring (10 exact / 3 adjacent), live leaderboard with movement, and moderated
fan chat with rate limiting.
Day 4: AI layer — template commentary on every ball with quota-capped LLM
enrichment for wickets and boundaries, and "Ask the match" answers grounded
in stored ball data with a numeric guardrail and plain refusals.

## AI behaviour

Commentary is generated instantly from ball data for every delivery, so the
feed never waits on an LLM. If `GROQ_API_KEY` or `GEMINI_API_KEY` is set,
big moments (wickets, fours, sixes, team milestones) are enriched
asynchronously under a daily cap (`AI_DAILY_CAP`, default 300) and pushed to
clients as a `commentary_update`. With no keys the app runs fully in
template/rule mode at zero cost. "Ask the match" computes answers from
stored balls; an LLM may only rephrase, and any answer containing a number
that is not in the retrieved facts is discarded in favour of the templated
answer. Questions the data cannot answer get a plain refusal, never an
invented number.

## Run locally

```bash
npm install
npm run build
npm start
```

Open http://localhost:4000

For frontend development with hot reload, run `npm start` in one terminal and
`npx vite --config client/vite.config.js` in another, then open
http://localhost:5173

## Environment

Copy `.env.example` to `.env`. If `MONGODB_URI` is empty in development, an
in-memory MongoDB starts automatically so the app runs with zero setup; data
resets on restart. Production requires `MONGODB_URI` (MongoDB Atlas) and a
strong `JWT_SECRET`.

## Test logins

- Admin: `admin@krikbuzz.live` / `admin12345`
- Fan: `fan@krikbuzz.live` / `fan12345`

Override both through environment variables before deploying.

## Tests

```bash
npm test
```

## AI usage log

AI assistance was used for planning, design boards, architecture, code drafting,
and test drafting. Every module is reviewed, run, and explained back by the
author before it is committed.
