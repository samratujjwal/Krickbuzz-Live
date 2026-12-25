import { useEffect, useRef, useState } from "react";
import { inningsLabel as inningsText, messageText, t } from "../i18n.js";

function formatRate(value) {
  return value === null || value === undefined ? "—" : Number(value).toFixed(2);
}

function highestScoreText(highestScore) {
  if (!highestScore) return "—";
  return `${highestScore.runs}${highestScore.notOut ? "*" : ""}`;
}

export function formChipText(entry, lang = "en") {
  const parts = [];
  if (entry.batting) {
    parts.push(t(lang, "player.formBatting", {
      runs: entry.batting.runs,
      notOut: entry.batting.notOut ? "*" : "",
      balls: entry.batting.ballsFaced
    }));
  }
  if (entry.bowling) {
    parts.push(t(lang, "player.formBowling", {
      wickets: entry.bowling.wickets,
      runs: entry.bowling.runsConceded,
      overs: entry.bowling.overs
    }));
  }
  return parts.join(" · ");
}

function statRows(player, lang) {
  return [
    [t(lang, "player.statMatches"), player.matches],
    [t(lang, "player.statInningsBatted"), player.inningsBatted],
    [t(lang, "player.statRuns"), player.batting.runs],
    [t(lang, "player.statBallsFaced"), player.batting.ballsFaced],
    [t(lang, "player.statFours"), player.batting.fours],
    [t(lang, "player.statSixes"), player.batting.sixes],
    [t(lang, "player.statStrikeRate"), formatRate(player.batting.strikeRate)],
    [t(lang, "player.statBattingAverage"), formatRate(player.batting.average)],
    [t(lang, "player.statNotOuts"), player.batting.notOuts],
    [t(lang, "player.statHighestScore"), highestScoreText(player.batting.highestScore)],
    [t(lang, "player.statInningsBowled"), player.inningsBowled],
    [t(lang, "player.statWickets"), player.bowling.wickets],
    [t(lang, "player.statOversBowled"), player.bowling.overs],
    [t(lang, "player.statRunsConceded"), player.bowling.runsConceded],
    [t(lang, "player.statEconomy"), formatRate(player.bowling.economy)],
    [t(lang, "player.statBowlingAverage"), formatRate(player.bowling.average)],
    [t(lang, "player.statBowlingStrikeRate"), formatRate(player.bowling.strikeRate)]
  ];
}

export default function PlayerProfileSheet({ playerName, onClose, initialPlayer = null, lang = "en" }) {
  const [player, setPlayer] = useState(initialPlayer);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(!initialPlayer);
  const [reloadKey, setReloadKey] = useState(0);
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

  useEffect(() => {
    if (!playerName) return undefined;
    if (initialPlayer && initialPlayer.name === playerName && reloadKey === 0) return undefined;
    let alive = true;
    setLoading(true);
    setError("");
    fetch(`/api/players/${encodeURIComponent(playerName)}`)
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.player) {
          const failed = new Error(data.error?.message || "player profile load failed");
          if (!data.error?.message) failed.i18nKey = "player.loadError";
          throw failed;
        }
        return data.player;
      })
      .then((nextPlayer) => {
        if (!alive) return;
        setPlayer(nextPlayer);
        setLoading(false);
      })
      .catch((fetchError) => {
        if (!alive) return;
        setError(fetchError.i18nKey ? { key: fetchError.i18nKey } : fetchError.message || { key: "player.loadErrorRetry" });
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [playerName, initialPlayer, reloadKey]);

  if (!playerName) return null;

  const shownPlayer = player && player.name === playerName ? player : null;
  const form = shownPlayer && Array.isArray(shownPlayer.form) ? shownPlayer.form : [];

  return (
    <div className="player-sheet-overlay" onClick={onClose}>
      <div
        className="player-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={t(lang, "player.aria", { name: playerName })}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="player-sheet-head">
          <div>
            <h2>{playerName}</h2>
            {shownPlayer && (
              <p className="player-sheet-team">
                {shownPlayer.teamName} · {shownPlayer.teamCode}
              </p>
            )}
          </div>
          <button
            type="button"
            ref={closeRef}
            className="player-sheet-close"
            onClick={onClose}
            aria-label={t(lang, "player.closeAria", { name: playerName })}
          >
            {t(lang, "common.close")}
          </button>
        </div>
        {loading && !shownPlayer && (
          <p className="muted player-sheet-note" aria-busy="true">{t(lang, "player.loading")}</p>
        )}
        {error && !shownPlayer && (
          <div className="player-sheet-error" role="alert">
            <p>{messageText(lang, error)}</p>
            <button
              type="button"
              className="player-retry-btn"
              onClick={() => setReloadKey((value) => value + 1)}
            >
              {t(lang, "common.tryAgain")}
            </button>
          </div>
        )}
        {!loading && !error && !shownPlayer && (
          <p className="muted player-sheet-note">{t(lang, "player.none")}</p>
        )}
        {shownPlayer && (
          <>
            <dl className="player-stats-grid">
              {statRows(shownPlayer, lang).map(([label, value]) => (
                <div className="player-stat" key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            <h3 className="player-form-title">{t(lang, "player.recentForm")}</h3>
            {form.length === 0 && (
              <p className="muted player-sheet-note">
                {t(lang, "player.noInnings")}
              </p>
            )}
            {form.length > 0 && (
              <ul className="player-form-chips">
                {form.map((entry, index) => (
                  <li
                    className="player-form-chip"
                    key={`${entry.matchId}:${entry.matchNumber}:${entry.innings}:${index}`}
                  >
                    <span className="player-form-match">
                      {t(lang, "player.formMatch", { match: entry.matchNumber, innings: inningsText(lang, entry.innings) })}
                    </span>
                    <strong>{formChipText(entry, lang)}</strong>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </div>
  );
}
