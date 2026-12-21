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

export default function PredictCard({ match, user, token, leaderboard, myPrediction, onPredict, currentOverRuns = 0, busy = false, message = "" }) {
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
    </section>
  );
}
