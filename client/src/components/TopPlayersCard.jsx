import { useEffect, useState } from "react";

function formatRate(value) {
  return value === null || value === undefined ? "—" : Number(value).toFixed(2);
}

function PlayerRows({ entries, valueText, detailText, onSelectPlayer }) {
  return (
    <ol className="top-player-list">
      {entries.map((entry, index) => (
        <li key={entry.name}>
          <button
            type="button"
            className="top-player-row"
            onClick={() => onSelectPlayer?.(entry.name)}
            aria-label={`View ${entry.name} profile`}
          >
            <span className="top-player-rank">{index + 1}</span>
            <span className="top-player-name">
              {entry.name}
              <span className="top-player-team">{entry.teamCode}</span>
            </span>
            <span className="top-player-value">
              {valueText(entry)}
              <span className="top-player-detail">{detailText(entry)}</span>
            </span>
          </button>
        </li>
      ))}
    </ol>
  );
}

export default function TopPlayersCard({ onSelectPlayer, initialData = null }) {
  const [data, setData] = useState(initialData);
  const [error, setError] = useState("");

  useEffect(() => {
    if (initialData) return undefined;
    let alive = true;
    async function load() {
      try {
        const res = await fetch("/api/players?limit=5");
        if (!res.ok) throw new Error("players unavailable");
        const next = await res.json();
        if (!alive) return;
        setData(next);
        setError("");
      } catch {
        if (alive) setError("Top players could not load. Retrying shortly.");
      }
    }
    load();
    const timer = setInterval(load, 20000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [initialData]);

  const topScorers = data && Array.isArray(data.topScorers) ? data.topScorers : [];
  const topWicketTakers = data && Array.isArray(data.topWicketTakers) ? data.topWicketTakers : [];
  const empty = data !== null && topScorers.length === 0 && topWicketTakers.length === 0;

  return (
    <section className="card top-players-card" aria-label="Top players">
      <h2>Top players</h2>
      {data === null && !error && (
        <p className="muted top-players-note" aria-busy="true">Loading top players...</p>
      )}
      {error && data === null && (
        <p className="top-players-error" role="alert">{error}</p>
      )}
      {empty && (
        <p className="muted top-players-note">
          No player stats yet. The lists update live as play unfolds.
        </p>
      )}
      {data !== null && !empty && (
        <>
          <h3 className="top-players-subtitle">Top scorers</h3>
          {topScorers.length === 0 && (
            <p className="muted top-players-note">No runs scored yet.</p>
          )}
          {topScorers.length > 0 && (
            <PlayerRows
              entries={topScorers}
              valueText={(entry) => `${entry.runs} runs`}
              detailText={(entry) => `SR ${formatRate(entry.strikeRate)}`}
              onSelectPlayer={onSelectPlayer}
            />
          )}
          <h3 className="top-players-subtitle">Top wicket-takers</h3>
          {topWicketTakers.length === 0 && (
            <p className="muted top-players-note">No wickets taken yet.</p>
          )}
          {topWicketTakers.length > 0 && (
            <PlayerRows
              entries={topWicketTakers}
              valueText={(entry) => `${entry.wickets} ${entry.wickets === 1 ? "wicket" : "wickets"}`}
              detailText={(entry) => `Econ ${formatRate(entry.economy)}`}
              onSelectPlayer={onSelectPlayer}
            />
          )}
          {error && <p className="top-players-error" role="alert">{error}</p>}
        </>
      )}
    </section>
  );
}
