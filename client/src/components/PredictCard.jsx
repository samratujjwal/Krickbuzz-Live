import { messageText, t } from "../i18n.js";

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

export function CaptainBadge({ captain, lang = "en" }) {
  if (!captain || !captain.player) return null;
  const scored = captain.status === "scored" && captain.bonusPoints !== null &&
    captain.bonusPoints !== undefined;
  return (
    <span className="captain-badge" aria-label={t(lang, "captain.badgeAria", { player: captain.player }) + (captain.teamCode ? t(lang, "captain.badgeTeam", { code: captain.teamCode }) : "") + (scored ? t(lang, "captain.badgeBonus", { points: captain.bonusPoints }) : "")}>
      <span className="captain-badge-mark" aria-hidden="true">C</span>
      <span className="captain-badge-name">{captain.player}</span>
      {captain.teamCode && <span className="captain-badge-team">{captain.teamCode}</span>}
      {scored && <span className="captain-badge-bonus">+{captain.bonusPoints}</span>}
    </span>
  );
}

function CaptainPicker({ match, user, captainState, onPickCaptain, onRetryCaptain, captainBusy, captainMessage, lang = "en" }) {
  const captain = captainState?.captain || null;
  const squads = Array.isArray(captainState?.squads) ? captainState.squads : [];
  const loading = Boolean(captainState?.loading);
  const error = captainState?.error || "";
  const locked = Boolean(captainState?.locked) || captainLockedForMatch(match) ||
    captain?.status === "scored";
  const scored = captain?.status === "scored";

  return (
    <div className="captain-picker" aria-label={t(lang, "captain.aria")}>
      <div className="captain-head">
        <h3>{t(lang, "captain.title")}</h3>
        <CaptainBadge captain={captain} lang={lang} />
      </div>
      <p className="captain-sub">
        {t(lang, "captain.sub")}
      </p>
      {loading && (
        <p className="captain-status" aria-busy="true">{t(lang, "captain.loadingSquads")}</p>
      )}
      {!loading && error && (
        <div className="captain-error-row">
          <p className="captain-status captain-error" role="alert">{messageText(lang, error)}</p>
          {onRetryCaptain && (
            <button type="button" className="captain-retry-btn" onClick={onRetryCaptain}>
              {t(lang, "common.retry")}
            </button>
          )}
        </div>
      )}
      {!loading && !error && squads.length === 0 && (
        <p className="captain-status">{t(lang, "captain.noSquads")}</p>
      )}
      {!loading && squads.map((squad) => (
        <div key={squad.code} className="captain-squad">
          <p className="captain-squad-name">
            <span className="captain-squad-code">{squad.code}</span> {squad.name}
          </p>
          <div className="captain-player-grid" role="group" aria-label={t(lang, "captain.squadAria", { name: squad.name })}>
            {(squad.players || []).map((player) => {
              const selected = captain?.player === player;
              return (
                <button
                  key={player}
                  type="button"
                  className={`captain-player-btn${selected ? " selected" : ""}`}
                  aria-pressed={selected}
                  aria-label={t(lang, selected ? "captain.selectedAria" : "captain.pickAria", { player, code: squad.code })}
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
          {t(lang, "captain.bonusPrefix")} <strong>{t(lang, "common.plusPts", { points: captain.bonusPoints })}</strong>
          {" "}{t(lang, "captain.bonusDetail", { runs: captain.captainRuns, wickets: captain.captainWickets })}
        </p>
      ) : locked ? (
        <p className="captain-status">
          {captain
            ? t(lang, "captain.lockedWith", { player: captain.player })
            : t(lang, "captain.lockedNone")}
        </p>
      ) : captain ? (
        <p className="captain-status">
          {t(lang, "captain.currentPrefix")} <strong>{captain.player}</strong>{t(lang, "captain.currentSuffix")}
        </p>
      ) : (
        <p className="captain-status">
          {user
            ? t(lang, "captain.noneUser")
            : t(lang, "captain.noneGuest")}
        </p>
      )}
      {captainBusy && <p className="captain-status" aria-busy="true">{t(lang, "captain.saving")}</p>}
      {captainMessage && <p className="captain-status captain-message">{messageText(lang, captainMessage)}</p>}
    </div>
  );
}

export default function PredictCard({ match, user, token, leaderboard, myPrediction, onPredict, currentOverRuns = 0, busy = false, message = "", captainState = null, onPickCaptain = null, onRetryCaptain = null, captainBusy = false, captainMessage = "", lang = "en" }) {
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
    <section className="card predict-card" aria-label={t(lang, "predict.aria")}>
      <div className="predict-head">
        <h2>{targetValid ? t(lang, "predict.title", { over: target.over }) : t(lang, "predict.closed")}</h2>
        <span className="predict-points">{rank ? t(lang, "predict.pointsRank", { points, rank }) : t(lang, "points.pts", { points })}</span>
      </div>
      <p className="predict-sub">
        {targetValid
          ? t(lang, "predict.sub", { innings: target.innings, over: target.over })
          : t(lang, "predict.subClosed")}
      </p>
      <div className="bucket-row" role="group" aria-label={t(lang, "predict.bucketAria")}>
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
              <span className="bucket-label">{t(lang, "predict.runsLabel")}</span>
            </button>
          );
        })}
      </div>
      {next && (
        <p className="predict-status">
          {t(lang, "predict.lockedPrefix")} <strong>{t(lang, "predict.lockedBucket", { bucket: next.bucket })}</strong> {t(lang, "predict.lockedSuffix", { over: next.over })}
        </p>
      )}
      {!user && targetValid && (
        <p className="predict-status">{t(lang, "predict.signIn")}</p>
      )}
      {message && <p className="predict-status predict-message">{messageText(lang, message)}</p>}
      {active && (
        <div className="predict-live">
          <span>{t(lang, "predict.liveOver", { over: active.over })} <strong>{t(lang, "predict.runsSoFar", { runs: currentOverRuns })}</strong> {t(lang, "predict.soFar")}</span>
          <span>{t(lang, "predict.yourBucket")} <strong>{active.bucket}</strong> {t(lang, "predict.tracking", { bucket: bucketForRuns(currentOverRuns) })}</span>
        </div>
      )}
      {lastResult && (
        <p className="predict-last">
          {t(lang, "predict.lastResult", { over: lastResult.over, runs: lastResult.runsScored ?? "—", bucket: lastResult.bucket })} <strong>{t(lang, "common.plusPts", { points: lastResult.points })}</strong>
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
        lang={lang}
      />
    </section>
  );
}
