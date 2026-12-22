# Krikbuzz Live — Submission pack

For the AccioJob India AI Open, Round 2. Nothing in this file submits
anything; the author reviews, deploys, and submits himself.

## What you built, in 3 lines (paste exactly)

Character count: 568 of 600 maximum, including the two line breaks
(566 excluding line breaks).

```
Krikbuzz Live is a real-time cricket match centre powered by a self-built simulator bowling a ball every 3 seconds across three always-live matches with a switcher and points table.
Fans follow scorebugs and ball-by-ball feeds over WebSockets with reconnect replay, predict the next over's run bucket for points on a live leaderboard, and chat under AI moderation.
AI writes instant template commentary with quota-capped LLM enrichment for big moments, Ask the match answers only from stored data, and Redis pub/sub with leader election is proven across two instances.
```

The AI walkthrough starts from this text, so every claim in it is built,
tested, and explainable: simulator, three matches with switcher and points
table (live link must run `MATCH_COUNT=3`), WebSocket replay, bucket
predictions, leaderboard, moderated chat, template commentary, quota-capped
enrichment, grounded Ask, and G1 Redis pub/sub + leader election shipped and
locally proven across two instances (`npm run two-instance`, 14/14 PASS x3;
managed `rediss://` untested in the proof script — say exactly that if
asked). G2 and the named bonuses are not claimed.

## Submission checklist

Deadline discipline: submit by the evening of 26 Dec. The rules page says
26 Dec 11:59 PM IST even though the dashboard shows 27 Dec; the earlier date
is the plan, the later one is only buffer.

### Repository

- [ ] Fresh public GitHub repository, created after 21 Dec 12:00 AM IST.
- [ ] Commits spread across the build days (Day 1 scaffold/auth/simulator,
      Day 2 WebSocket replay, Day 3 predictions/chat, Day 4 AI/Ask,
      Day 5 deploy/docs, Tier S Redis/multi-match/tournament/proof/docs),
      each with a human one-line message.
- [ ] `README.md` present and final: features M1–M7, run steps, env table,
      test logins, test count, deploy steps, AI usage log, known limits.
- [ ] `ARCHITECTURE.md` present and as-built: diagram, data model and
      indexes, API/WebSocket contract, invariants, failure modes, capacity,
      scale-out path with G1 shipped and locally proven two-instance
      (managed Redis untested in the proof script).
- [ ] No secrets in the repo or its history: `.env` gitignored and never
      committed, no Atlas URI, JWT secret, or API keys in any file or commit.
      Check `git log -p` for `.env` before making the repo public.
- [ ] `.env.example` contains variable names and safe defaults only.
- [ ] Test logins in README match what the live deployment actually seeds.

### Live link

- [ ] Deployed on Render free from the public repo: build
      `npm install && npm run build`, start `npm start`,
      `NODE_ENV=production`, Atlas `MONGODB_URI`, strong `JWT_SECRET`,
      seeded admin/fan credentials set in env, `MATCH_COUNT=3` and
      `REDIS_URL` set to a managed Redis `rediss://` URL (e.g. Upstash) so
      the live link matches the 3-lines claims. Fallback if Redis is not
      ready: `MATCH_COUNT=1`, no `REDIS_URL` — but then revise the 3-lines
      text before submitting, and never point `REDIS_URL` at a dead Redis
      (the instance stays follower by design and will not tick).
- [ ] Atlas Network Access allows `0.0.0.0/0`.
- [ ] Keep-alive monitor pinging `/api/health` every 10 minutes, and a
      calendar note to keep service + monitor alive until at least 31 Jan.
- [ ] Incognito check on the live link: match live without login, score
      ticking every 3 seconds, feed updating without refresh, all three
      matches switchable with live mini-scores, points table rendering.
- [ ] `GET /api/health` on the live link returns exactly `{"status":"ok"}`.
- [ ] Fan login works live; predict the next over; points land at over end;
      leaderboard moves.
- [ ] Chat works live; an abusive message is blocked in place (422) and does
      not appear for another viewer.
- [ ] Ask works live: a grounded question answers with the evidence line;
      "Will it rain?" gets the plain refusal.
- [ ] Admin login works live; pause holds the score, bowl-one advances one
      ball, resume restarts the tick. Resume before submitting — never leave
      the demo paused for judges.
- [ ] Close a tab for 15 seconds and reopen: missed balls are already in the
      feed, no duplicates. This is the reconnect-replay proof.
- [ ] Mobile width check on the live link: single column, scorebug readable,
      bucket buttons tappable, chat input reachable.

### Submission form

- [ ] GitHub repository link: public, opens in incognito.
- [ ] Live link: opens in incognito, working without the author present.
- [ ] "What you built, in 3 lines": paste the text above (568/600 chars).
- [ ] Declaration checkbox: repo public, README.md and ARCHITECTURE.md
      present, built by the author who understands every line.
- [ ] Submit once, deliberately: links lock after submission. Screenshot the
      confirmation.
- [ ] After submitting, do not delete the Render service, Atlas cluster, or
      keep-alive monitor before 31 Jan. Fixes after submission only if the
      platform offers a correction chance; the live link must keep working.

## Walkthrough revision topics

The walkthrough is 50% of the score, camera and mic on, one attempt.
Revise these aloud until each answer is under a minute:

1. Why a modular monolith in one process, and what would you extract first?
2. Persist-before-publish: what breaks if you publish first?
3. Reconnect replay: `since`, buffering during replay, dedupe by `seq`,
   snapshot cases (no `since`, future `since`, pruned window).
4. Why `seq` never resets and why `matchNumber` is in the prediction key.
5. Prediction locking by server state, including the wide/no-ball loophole.
6. Idempotent scoring: conditional transition gating the points increment.
7. Why template commentary first and LLM only for big moments: 28,800
   balls/day against free quota, feed latency independence.
8. Numeric guardrail: how invented numbers are caught, including the
   overs-decimal case; why Ask refuses instead of guessing.
9. Moderation before storage, rate limiting, and what the local lexicon
   misses that an LLM classifier would catch.
10. Why MongoDB Atlas over a compute-capped free Postgres; retention pruning
    maths for 31 Jan.
11. Auth: JWT, bcrypt, server-side roles, why the socket is read-only.
12. What breaks first at 100,000 fans, and the Redis pub/sub + leader
    election layer (G1) you shipped: proof numbers (14/14 x3, fan-out
    18-24 ms, SIGKILL takeover 9.28-12.70 s), honest limits (local Redis
    only in the proof script, `MATCH_COUNT=1` proof, graceful release
    unmeasured), and the dead-Redis-stays-follower design choice.
13. Where AI helped in the build, what the verifier caught, and one defect
    you fixed yourself — have a concrete example ready.
14. Failure modes: Render sleep, database down, LLM down, duplicate races.

## Honest limits to state if asked

- Live link is a single free instance; G1 is shipped and locally proven
  across two instances, managed Redis untested in the proof script.
  G2 and bonuses not built.
- Commentary/Ask run in template/rule mode without LLM keys; enrichment is
  quota-capped when keys exist.
- Ball retention is the last ~5,000 balls; older replay becomes a snapshot.
- Free-tier hosting: keep-alive dependent, about a minute to wake if it
  ever sleeps.
