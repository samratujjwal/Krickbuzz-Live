import { useEffect, useRef, useState } from "react";
import { inningsLabel as inningsText, messageText, t } from "../i18n.js";

export function formatPercent(value) {
  if (value === null || value === undefined) return "—";
  const number = Number(value);
  return Number.isFinite(number) ? `${number.toFixed(1)}%` : "—";
}

export function formatJoinedDate(value, lang = "en") {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(lang === "hi" ? "hi-IN" : "en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata"
  }).format(date);
}

export function resultLabel(result, lang = "en") {
  if (result === "exact") return t(lang, "result.exact");
  if (result === "adjacent") return t(lang, "result.adjacent");
  if (result === "miss") return t(lang, "result.miss");
  if (result === "voided") return t(lang, "result.voided");
  return t(lang, "result.pending");
}

function predictionDetail(entry, lang) {
  if (entry.result === "pending") return t(lang, "profile.predPending", { bucket: entry.bucket });
  if (entry.result === "voided") return t(lang, "profile.predVoided", { bucket: entry.bucket });
  return t(lang, "profile.predActual", {
    bucket: entry.bucket,
    actual: entry.actualBucket,
    runs: entry.runsScored
  });
}

function captainDetail(entry, lang) {
  if (entry.status !== "scored") return t(lang, "profile.captainWaiting");
  const runs = entry.captainRuns ?? 0;
  const wickets = entry.captainWickets ?? 0;
  return t(lang, "profile.captainScored", {
    runs,
    wickets,
    wicketsLabel: t(lang, wickets === 1 ? "unit.wicket" : "unit.wickets")
  });
}

function ProfileAvatar({ name }) {
  const initial = name ? name.trim().charAt(0).toUpperCase() : "";
  return (
    <span className="profile-avatar" aria-hidden="true">
      {initial || (
        <svg
          viewBox="0 0 24 24"
          width="26"
          height="26"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          focusable="false"
        >
          <circle cx="12" cy="8" r="4" />
          <path d="M4 21c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5" />
        </svg>
      )}
    </span>
  );
}

function StatTile({ label, value }) {
  return (
    <div className="profile-stat">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

export function ProfileCard({
  user,
  stats,
  loading,
  error,
  showSignIn = false,
  onRetry,
  onSignIn,
  onSignOut,
  onClose,
  lang = "en"
}) {
  const closeRef = useRef(null);
  const restoreFocusRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    restoreFocusRef.current = document.activeElement;
    const timer = setTimeout(() => closeRef.current?.focus(), 50);
    function onKey(event) {
      if (event.key === "Escape") onCloseRef.current?.();
    }
    document.addEventListener("keydown", onKey);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("keydown", onKey);
      if (restoreFocusRef.current && typeof restoreFocusRef.current.focus === "function") {
        restoreFocusRef.current.focus();
      }
    };
  }, []);

  const displayName = stats?.user?.name || user?.name || null;
  const joined = stats ? formatJoinedDate(stats.user?.joinedAt, lang) : null;
  const rawPredictions =
    stats?.predictions && typeof stats.predictions === "object" ? stats.predictions : {};
  const predictions = {
    made: rawPredictions.made ?? 0,
    scored: rawPredictions.scored ?? 0,
    pending: rawPredictions.pending ?? 0,
    exact: rawPredictions.exact ?? 0,
    adjacent: rawPredictions.adjacent ?? 0,
    miss: rawPredictions.miss ?? 0,
    accuracy: rawPredictions.accuracy ?? null,
    scoringRate: rawPredictions.scoringRate ?? null,
    currentStreak: rawPredictions.currentStreak ?? 0,
    bestStreak: rawPredictions.bestStreak ?? 0,
    pointsEarned: rawPredictions.pointsEarned ?? 0
  };
  const rawCaptain =
    stats?.captain && typeof stats.captain === "object" ? stats.captain : {};
  const captain = {
    picks: rawCaptain.picks ?? 0,
    scored: rawCaptain.scored ?? 0,
    pending: rawCaptain.pending ?? 0,
    bonusPoints: rawCaptain.bonusPoints ?? 0
  };
  const recentPredictions = stats && Array.isArray(stats.recentPredictions)
    ? stats.recentPredictions
    : [];
  const recentCaptainPicks = stats && Array.isArray(stats.recentCaptainPicks)
    ? stats.recentCaptainPicks
    : [];

  return (
    <div className="profile-overlay" onClick={onClose}>
      <div
        className="profile-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="profile-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="profile-head">
          <h2 id="profile-title">{t(lang, "profile.title")}</h2>
          <button
            type="button"
            ref={closeRef}
            className="profile-close-btn"
            onClick={onClose}
            aria-label={t(lang, "profile.closeAria")}
          >
            {t(lang, "common.close")}
          </button>
        </div>

        {!user && (
          <div className="profile-guest">
            <ProfileAvatar name={null} />
            <p className="profile-guest-title">{t(lang, "profile.guestTitle")}</p>
            <p className="muted profile-note">
              {t(lang, "profile.guestNote")}
            </p>
            {onSignIn && (
              <button type="button" className="profile-primary-btn" onClick={onSignIn}>
                {t(lang, "auth.signIn")}
              </button>
            )}
          </div>
        )}

        {user && loading && !stats && (
          <p className="muted profile-note" aria-busy="true">{t(lang, "profile.loading")}</p>
        )}

        {user && error && !stats && (
          <div className="profile-error" role="alert">
            <p>{messageText(lang, error)}</p>
            <div className="profile-error-actions">
              {showSignIn && onSignIn && (
                <button type="button" className="profile-primary-btn" onClick={onSignIn}>
                  {t(lang, "auth.signIn")}
                </button>
              )}
              {onRetry && (
                <button type="button" className="profile-retry-btn" onClick={onRetry}>
                  {t(lang, "common.tryAgain")}
                </button>
              )}
            </div>
          </div>
        )}

        {user && stats && (
          <>
            <section className="profile-hero" aria-label={t(lang, "profile.heroAria")}>
              <ProfileAvatar name={displayName} />
              <div className="profile-hero-main">
                <p className="profile-name">{displayName}</p>
                {joined && <p className="profile-joined">{t(lang, "profile.joined", { date: joined })}</p>}
              </div>
              <div className="profile-hero-points">
                <span className="profile-points-value">{stats.totalPoints ?? 0}</span>
                <span className="profile-points-label">{t(lang, "profile.pointsLabel")}</span>
              </div>
              <span className="profile-rank-chip">
                {stats.rank ? t(lang, "profile.rank", { rank: stats.rank }) : t(lang, "profile.rankNone")}
              </span>
            </section>

            <ul className="profile-chips" aria-label={t(lang, "profile.chipsAria")}>
              <li className="profile-chip">
                <span className="profile-chip-value">{formatPercent(predictions.accuracy)}</span>
                <span className="profile-chip-label">{t(lang, "profile.exactAccuracy")}</span>
              </li>
              <li className="profile-chip">
                <span className="profile-chip-value">{formatPercent(predictions.scoringRate)}</span>
                <span className="profile-chip-label">{t(lang, "profile.scoringRate")}</span>
              </li>
              <li className="profile-chip">
                <span className="profile-chip-value">{predictions.currentStreak}</span>
                <span className="profile-chip-label">{t(lang, "profile.currentStreak")}</span>
              </li>
              <li className="profile-chip">
                <span className="profile-chip-value">{predictions.bestStreak}</span>
                <span className="profile-chip-label">{t(lang, "profile.bestStreak")}</span>
              </li>
            </ul>

            <dl className="profile-stats-grid" aria-label={t(lang, "profile.statsAria")}>
              <StatTile label={t(lang, "profile.predictionsMade")} value={predictions.made} />
              <StatTile label={t(lang, "profile.scored")} value={predictions.scored} />
              <StatTile label={t(lang, "result.pending")} value={predictions.pending} />
              <StatTile label={t(lang, "result.exact")} value={predictions.exact} />
              <StatTile label={t(lang, "result.adjacent")} value={predictions.adjacent} />
              <StatTile label={t(lang, "result.miss")} value={predictions.miss} />
              <StatTile label={t(lang, "profile.captainPicks")} value={captain.picks} />
              <StatTile label={t(lang, "profile.captainBonus")} value={captain.bonusPoints} />
              <StatTile label={t(lang, "profile.chatMessages")} value={stats.chatMessages ?? 0} />
            </dl>

            <h3 className="profile-section-title">{t(lang, "profile.recentPredictions")}</h3>
            {recentPredictions.length === 0 ? (
              <p className="muted profile-note">
                {t(lang, "profile.noPredictions")}
              </p>
            ) : (
              <ul className="profile-history" aria-label={t(lang, "profile.recentPredictions")}>
                {recentPredictions.map((entry) => (
                  <li className="profile-history-row" key={entry.id}>
                    <div className="profile-history-main">
                      <span className="profile-history-title">
                        {t(lang, "profile.predTitle", { over: entry.over, innings: inningsText(lang, entry.innings), match: entry.matchNumber })}
                      </span>
                      <span className="profile-history-detail">{predictionDetail(entry, lang)}</span>
                    </div>
                    <span className={`profile-result-pill ${entry.result}`}>
                      {resultLabel(entry.result, lang)}
                    </span>
                    <strong className="profile-history-points">
                      {entry.result === "pending" || entry.result === "voided"
                        ? "—"
                        : t(lang, "common.plusPts", { points: entry.points })}
                    </strong>
                  </li>
                ))}
              </ul>
            )}

            <h3 className="profile-section-title">{t(lang, "profile.captainHistory")}</h3>
            {recentCaptainPicks.length === 0 ? (
              <p className="muted profile-note">
                {t(lang, "profile.noCaptain")}
              </p>
            ) : (
              <ul className="profile-history" aria-label={t(lang, "profile.captainHistory")}>
                {recentCaptainPicks.map((entry) => (
                  <li className="profile-history-row" key={entry.id}>
                    <div className="profile-history-main">
                      <span className="profile-history-title">
                        {t(lang, "profile.captainTitle", { player: entry.player, code: entry.teamCode })}
                      </span>
                      <span className="profile-history-detail">
                        {t(lang, "profile.captainMatch", { match: entry.matchNumber, detail: captainDetail(entry, lang) })}
                      </span>
                    </div>
                    <span
                      className={`profile-result-pill ${entry.status === "scored" ? "exact" : "pending"}`}
                    >
                      {t(lang, entry.status === "scored" ? "profile.scored" : "result.pending")}
                    </span>
                    <strong className="profile-history-points">
                      {entry.status === "scored" ? t(lang, "profile.plusBonus", { points: entry.bonusPoints ?? 0 }) : "—"}
                    </strong>
                  </li>
                ))}
              </ul>
            )}

            {onSignOut && (
              <button type="button" className="profile-signout-btn" onClick={onSignOut}>
                {t(lang, "auth.signOut")}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export default function ProfileView({
  user,
  token,
  onClose,
  onSignIn,
  onSignOut,
  initialStats = null,
  lang = "en"
}) {
  const [stats, setStats] = useState(initialStats);
  const [error, setError] = useState("");
  const [showSignIn, setShowSignIn] = useState(false);
  const [loading, setLoading] = useState(Boolean(user && token && !initialStats));
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (!user || !token) return undefined;
    if (initialStats && reloadKey === 0) return undefined;
    let alive = true;
    setLoading(true);
    setError("");
    setShowSignIn(false);
    fetch("/api/users/me/stats", {
      headers: { Authorization: `Bearer ${token}` }
    })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (res.status === 401) {
          const expired = new Error("session expired");
          expired.sessionExpired = true;
          expired.i18nKey = "profile.sessionExpired";
          throw expired;
        }
        if (!res.ok || !data.predictions || !data.captain) {
          const failed = new Error(data.error?.message || "profile load failed");
          if (!data.error?.message) failed.i18nKey = "profile.loadError";
          throw failed;
        }
        return data;
      })
      .then((data) => {
        if (!alive) return;
        setStats(data);
        setLoading(false);
      })
      .catch((fetchError) => {
        if (!alive) return;
        setError(fetchError.i18nKey ? { key: fetchError.i18nKey } : fetchError.message || { key: "profile.loadError" });
        setShowSignIn(Boolean(fetchError.sessionExpired));
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [user, token, initialStats, reloadKey]);

  return (
    <ProfileCard
      user={user}
      stats={stats}
      loading={loading}
      error={error}
      showSignIn={showSignIn}
      onRetry={() => setReloadKey((value) => value + 1)}
      onSignIn={onSignIn}
      onSignOut={onSignOut}
      onClose={onClose}
      lang={lang}
    />
  );
}
