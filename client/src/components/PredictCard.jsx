const BUCKETS = ["0-5", "6-10", "11+"];

export function predictionTarget(match) {
  const legalBalls = match.score.legalBalls;
  const over = legalBalls % 6 === 0
    ? legalBalls / 6 + 1
    : Math.floor(legalBalls / 6) + 2;
  return { matchNumber: match.matchNumber, innings: match.innings, over };
}

function bucketForRuns(runs) {
  if (runs <= 5) return "0-5";
  if (runs <= 10) return "6-10";
  return "11+";
}

export function captainLockedForMatch(match) {
  if (!match || !match.score) return true;
  const over = Math.floor((Number(match.score.legalBalls) || 0) / 6) + 1;
  return match.status === "completed" || match.innings !== 1 || over >= 5;
}

export function CaptainBadge({ captain }) {
  if (!captain || !captain.player) return null;
  const scored = captain.status === "scored" && captain.bonusPoints !== null &&
    captain.bonusPoints !== undefined;
  return (
    <span className="captain-badge" aria-label={`Captain ${captain.player}${captain.teamCode ? `, ${captain.teamCode}` : ""}${scored ? `, bonus ${captain.bonusPoints} points` : ""}`}>
      <span className="captain-badge-mark" aria-hidden="true">C</span>
      <span className="captain-badge-name">{captain.player}</span>
      {captain.teamCode && <span className="captain-badge-team">{captain.teamCode}</span>}
      {scored && <span className="captain-badge-bonus">+{captain.bonusPoints}</span>}
    </span>
  );
}

function CaptainPicker({ match, user, captainState, onPickCaptain, onRetryCaptain, captainBusy, captainMessage }) {
  const captain = captainState?.captain || null;
  const squads = Array.isArray(captainState?.squads) ? captainState.squads : [];
  const loading = Boolean(captainState?.loading);
  const error = captainState?.error || "";
  const locked = Boolean(captainState?.locked) || captainLockedForMatch(match) ||
    captain?.status === "scored";
  const scored = captain?.status === "scored";

  return (
    <div className="captain-picker" aria-label="Pick your captain">
      <div className="captain-head">
        <h3>Your captain</h3>
        <CaptainBadge captain={captain} />
      </div>
      <p className="captain-sub">
        Pick one captain from either squad. You can change your pick until over 5 of
        innings 1 starts. At match end your captain earns bonus points: runs scored
        plus 20 for every wicket taken.
      </p>
      {loading && (
        <p className="captain-status" aria-busy="true">Loading squads...</p>
      )}
      {!loading && error && (
        <div className="captain-error-row">
          <p className="captain-status captain-error" role="alert">{error}</p>
          {onRetryCaptain && (
            <button type="button" className="captain-retry-btn" onClick={onRetryCaptain}>
              Retry
            </button>
          )}
        </div>
      )}
      {!loading && !error && squads.length === 0 && (
        <p className="captain-status">Squads are not available yet.</p>
      )}
      {!loading && squads.map((squad) => (
        <div key={squad.code} className="captain-squad">
          <p className="captain-squad-name">
            <span className="captain-squad-code">{squad.code}</span> {squad.name}
          </p>
          <div className="captain-player-grid" role="group" aria-label={`${squad.name} squad`}>
            {(squad.players || []).map((player) => {
              const selected = captain?.player === player;
              return (
                <button
                  key={player}
                  type="button"
                  className={`captain-player-btn${selected ? " selected" : ""}`}
                  aria-pressed={selected}
                  aria-label={`${selected ? "Captain" : "Pick"} ${player} (${squad.code}) as captain`}
                  disabled={locked || captainBusy}
                  onClick={() => onPickCaptain && onPickCaptain(player)}
                >
                  <span className="captain-player-name">{player}</span>
                  {selected && <span className="captain-player-mark" aria-hidden="true">C</span>}
                </button>
              );
            })}
          </div>
        </div>
      ))}
      {scored ? (
        <p className="captain-status captain-scored">
          Captain bonus: <strong>+{captain.bonusPoints} pts</strong>
          {" "}({captain.captainRuns} runs, {captain.captainWickets} wickets).
        </p>
      ) : locked ? (
        <p className="captain-status">
          {captain
            ? `Captain locked: ${captain.player}. Picks locked when over 5 of innings 1 started.`
            : "Captain picks are locked for this match. They locked when over 5 of innings 1 started."}
        </p>
      ) : captain ? (
        <p className="captain-status">
          Captain: <strong>{captain.player}</strong>. You can change this pick until
          over 5 of innings 1 starts.
        </p>
      ) : (
        <p className="captain-status">
          {user
            ? "No captain picked yet for this match."
            : "Sign in to pick your captain for this match."}
        </p>
      )}
      {captainBusy && <p className="captain-status" aria-busy="true">Saving your captain...</p>}
      {captainMessage && <p className="captain-status captain-message">{captainMessage}</p>}
    </div>
  );
}

export default function PredictCard({ match, user, token, leaderboard, myPrediction, onPredict, currentOverRuns = 0, busy = false, message = "", captainState = null, onPickCaptain = null, onRetryCaptain = null, captainBusy = false, captainMessage = "" }) {
  const target = predictionTarget(match);
  const next = myPrediction?.next || null;
  const active = myPrediction?.active || null;
  const lastResult = myPrediction?.lastResult || null;
  const points = myPrediction?.points ?? user?.totalPoints ?? 0;
  const myEntry = user && leaderboard
    ? leaderboard.find((entry) => entry.userId === user.id)
    : null;
  const rank = myPrediction?.rank ?? myEntry?.rank ?? null;
  const targetValid = target.over <= 20 && match.status !== "completed";

  return (
    <section className="card predict-card" aria-label="Predict the next over">
      <div className="predict-head">
        <h2>{targetValid ? `Predict over ${target.over}` : "Predictions closed"}</h2>
        <span className="predict-points">{points} pts{rank ? ` · Rank ${rank}` : ""}</span>
      </div>
      <p className="predict-sub">
        {targetValid
          ? `How many runs in innings ${target.innings}, over ${target.over}? Locks at the first ball. Exact bucket 10 pts, adjacent 3 pts.`
          : "The next prediction window opens with the next innings."}
      </p>
      <div className="bucket-row" role="group" aria-label="Run bucket">
        {BUCKETS.map((bucket) => {
          const selected = next?.bucket === bucket;
          return (
            <button
              key={bucket}
              type="button"
              className={`bucket-btn${selected ? " selected" : ""}`}
              aria-pressed={selected}
              disabled={!targetValid || busy || Boolean(next)}
              onClick={() => onPredict(bucket)}
            >
              <span className="bucket-value">{bucket}</span>
              <span className="bucket-label">runs</span>
            </button>
          );
        })}
      </div>
      {next && (
        <p className="predict-status">
          Locked in: <strong>{next.bucket} runs</strong> in over {next.over}. One prediction per over.
        </p>
      )}
      {!user && targetValid && (
        <p className="predict-status">Sign in to lock your prediction.</p>
      )}
      {message && <p className="predict-status predict-message">{message}</p>}
      {active && (
        <div className="predict-live">
          <span>Over {active.over} live: <strong>{currentOverRuns} runs</strong> so far</span>
          <span>Your bucket <strong>{active.bucket}</strong> · tracking {bucketForRuns(currentOverRuns)}</span>
        </div>
      )}
      {lastResult && (
        <p className="predict-last">
          Last result: over {lastResult.over} scored {lastResult.runsScored ?? "—"} runs,
          you picked {lastResult.bucket}, <strong>+{lastResult.points} pts</strong>
        </p>
      )}
      <CaptainPicker
        match={match}
        user={user}
        captainState={captainState}
        onPickCaptain={onPickCaptain}
        onRetryCaptain={onRetryCaptain}
        captainBusy={captainBusy}
        captainMessage={captainMessage}
      />
    </section>
  );
}
