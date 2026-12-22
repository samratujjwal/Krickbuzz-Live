# Krikbuzz Live — Submission pack

For the AccioJob India AI Open, Round 2. Nothing in this file submits
anything; the author reviews, deploys, and submits himself.

## What you built, in 3 lines (paste exactly)

Character count: 562 of 600 maximum, including the two line breaks
(560 excluding line breaks).

```
Krikbuzz Live is a real-time cricket centre: a self-built simulator bowls a ball every 3 seconds across three live matches with a switcher, points table and results.
Fans follow WebSocket feeds with reconnect replay, predict overs for leaderboard points, pick a captain, react live, chat under moderation, tap player profiles and share a scorecard PNG.
AI adds template-first English and Hindi (Devanagari) commentary, a guarded three-highlight innings summary and grounded Ask by voice or text; Redis pub/sub with leader election is proven across two instances.
```

The AI walkthrough starts from this text, so every claim in it is built,
tested, and explainable: simulator, three matches with switcher, points
table and results (live link must run `MATCH_COUNT=3`), WebSocket replay,
bucket predictions, leaderboard, captain pick (one per fan per match, locks
at innings 1 over 5, match-end bonus = captain runs + 20 x wickets),
reactions, moderated chat, player profiles, share scorecard PNG,
template-first English/Hindi commentary with quota-capped LLM enrichment,
the G2 three-highlight innings summary, grounded Ask by voice or text, and
G1 Redis pub/sub + leader election shipped and locally proven across two
instances (`npm run two-instance`, 14/14 PASS x3; managed `rediss://`
untested in the proof script — say exactly that if asked). Two honest
caveats if asked: voice Ask's real microphone is UNTESTED on a real device
(mocked speech API in tests), and the share card's real Web Share path is
UNTESTED while its download fallback is click-verified. Push notifications
and an offline PWA are not built and not claimed. Guardrail wording, if
asked: membership only — no invented name or number outside the fact set
can pass; role swaps/misattribution within the facts can, so the template
fallback is the safe floor. Never say the AI never invents facts,
unqualified.

## Submission checklist

Deadline discipline: submit by the evening of 26 Dec. The rules page says
26 Dec 11:59 PM IST even though the dashboard shows 27 Dec; the earlier date
is the plan, the later one is only buffer.

### Repository

- [ ] Fresh public GitHub repository, created after 21 Dec 12:00 AM IST.
- [ ] Commits spread across the build days (Day 1 scaffold/auth/simulator,
      Day 2 WebSocket replay, Day 3 predictions/chat, Day 4 AI/Ask,
      Day 5 deploy/docs, Tier S Redis/multi-match/tournament/proof/docs,
      Tier A summary/Hindi, players/voice/reactions, captain/share/docs),
      each with a human one-line message.
- [ ] `README.md` present and final: features M1–M7, Tier A status table
      (incl. UNTESTED voice mic / Web Share), run steps, env table, test
      logins, test count 581 passed/16 skipped (597 with Redis), deploy
      steps, AI usage log, known limits.
- [ ] `ARCHITECTURE.md` present and as-built: diagram, data model and
      indexes (incl. inningsSummaries, playerStats, captainPicks), API/
      WebSocket contract, guardrail narrow claim, invariants, failure
      modes, capacity, scale-out path with G1 shipped and locally proven
      two-instance (managed Redis untested in the proof script).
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
      matches switchable with live mini-scores, points table rendering,
      EN/HI toggle switching the feed, player name opening a profile,
      reactions moving, share button downloading a PNG. After an innings
      ends, the three-highlight summary card appears.
- [ ] `GET /api/health` on the live link returns exactly `{"status":"ok"}`.
- [ ] Fan login works live; predict the next over; points land at over end;
      leaderboard moves.
- [ ] Chat works live; an abusive message is blocked in place (422) and does
      not appear for another viewer.
- [ ] Ask works live: a grounded question answers with the evidence line;
      "Will it rain?" gets the plain refusal. Try the voice mic on your own
      device once before submitting (real microphone was UNTESTED in the
      build); if it fails there, text Ask still carries the claim — say so
      honestly if asked.
- [ ] Captain pick works live before innings 1 over 5 (pick, change, lock
      message after over 5 starts); bonus lands at match end.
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
- [ ] "What you built, in 3 lines": paste the text above (562/600 chars).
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
8. Membership guardrail: how invented names/numbers outside the fact set
   are caught (English + closed-vocabulary Hindi, spelled-out numbers),
   what it cannot catch (role swaps within the facts), and why Ask refuses
   instead of guessing.
9. Moderation before storage, rate limiting, and what the local lexicon
   misses that an LLM classifier would catch.
10. Why MongoDB Atlas over a compute-capped free Postgres; retention pruning
    maths for 31 Jan.
11. Auth: JWT, bcrypt, server-side roles, why the socket is read-only.
12. Tier A depth: how the innings summary is computed and guarded, why the
    guardrail is a membership claim (not "never invents"), Hindi
    closed-vocabulary check, player-stats cache, captain lock + match-end
    bonus maths, reactions outside MongoDB, client-canvas share card, and
    the two UNTESTED paths (real mic, real Web Share) stated plainly.
13. What breaks first at 100,000 fans, and the Redis pub/sub + leader
    election layer (G1) you shipped: proof numbers (14/14 x3, fan-out
    18-24 ms, SIGKILL takeover 9.28-12.70 s), honest limits (local Redis
    only in the proof script, `MATCH_COUNT=1` proof, graceful release
    unmeasured), and the dead-Redis-stays-follower design choice.
14. Where AI helped in the build, what the verifier caught, and one defect
    you fixed yourself — have a concrete example ready.
15. Failure modes: Render sleep, database down, LLM down, duplicate races.

## Honest limits to state if asked

- Live link is a single free instance; G1 is shipped and locally proven
  across two instances, managed Redis untested in the proof script.
  G2 summary, Hindi, player profiles, reactions, and captain are shipped;
  push notifications and offline PWA are not built.
- Voice Ask real microphone UNTESTED on device; share card real Web Share
  UNTESTED, download fallback click-verified.
- Commentary, summary, and Ask run in template/rule mode without LLM keys;
  LLM phrasing is quota-capped and membership-guarded when keys exist.
- Ball retention is the last ~5,000 balls; older replay becomes a snapshot.
- Free-tier hosting: keep-alive dependent, about a minute to wake if it
  ever sleeps.
