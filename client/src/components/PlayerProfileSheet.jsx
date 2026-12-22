import { useEffect, useRef, useState } from "react";

function formatRate(value) {
  return value === null || value === undefined ? "—" : Number(value).toFixed(2);
}

function highestScoreText(highestScore) {
  if (!highestScore) return "—";
  return `${highestScore.runs}${highestScore.notOut ? "*" : ""}`;
}

export function formChipText(entry) {
  const parts = [];
  if (entry.batting) {
    parts.push(
      `${entry.batting.runs}${entry.batting.notOut ? "*" : ""} off ${entry.batting.ballsFaced}`
    );
  }
  if (entry.bowling) {
    parts.push(`${entry.bowling.wickets}/${entry.bowling.runsConceded} in ${entry.bowling.overs} ov`);
  }
  return parts.join(" · ");
}

function statRows(player) {
  return [
    ["Matches", player.matches],
    ["Innings batted", player.inningsBatted],
    ["Runs", player.batting.runs],
    ["Balls faced", player.batting.ballsFaced],
    ["Fours", player.batting.fours],
    ["Sixes", player.batting.sixes],
    ["Strike rate", formatRate(player.batting.strikeRate)],
    ["Batting average", formatRate(player.batting.average)],
    ["Not outs", player.batting.notOuts],
    ["Highest score", highestScoreText(player.batting.highestScore)],
    ["Innings bowled", player.inningsBowled],
    ["Wickets", player.bowling.wickets],
    ["Overs bowled", player.bowling.overs],
    ["Runs conceded", player.bowling.runsConceded],
    ["Economy", formatRate(player.bowling.economy)],
    ["Bowling average", formatRate(player.bowling.average)],
    ["Bowling strike rate", formatRate(player.bowling.strikeRate)]
  ];
}

export default function PlayerProfileSheet({ playerName, onClose, initialPlayer = null }) {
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
          throw new Error(data.error?.message || "Player profile could not load.");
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
        setError(fetchError.message || "Player profile could not load. Try again.");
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
        aria-label={`${playerName} profile`}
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
            aria-label={`Close ${playerName} profile`}
          >
            Close
          </button>
        </div>
        {loading && !shownPlayer && (
          <p className="muted player-sheet-note" aria-busy="true">Loading player profile...</p>
        )}
        {error && !shownPlayer && (
          <div className="player-sheet-error" role="alert">
            <p>{error}</p>
            <button
              type="button"
              className="player-retry-btn"
              onClick={() => setReloadKey((value) => value + 1)}
            >
              Try again
            </button>
          </div>
        )}
        {!loading && !error && !shownPlayer && (
          <p className="muted player-sheet-note">No profile available for this player yet.</p>
        )}
        {shownPlayer && (
          <>
            <dl className="player-stats-grid">
              {statRows(shownPlayer).map(([label, value]) => (
                <div className="player-stat" key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            <h3 className="player-form-title">Recent form</h3>
            {form.length === 0 && (
              <p className="muted player-sheet-note">
                No innings yet. Stats fill in once this player bats or bowls.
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
                      Match {entry.matchNumber} · {entry.innings === 1 ? "1st" : "2nd"} innings
                    </span>
                    <strong>{formChipText(entry)}</strong>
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
