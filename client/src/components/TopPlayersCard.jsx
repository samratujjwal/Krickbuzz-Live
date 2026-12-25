import { useEffect, useState } from "react";
import { messageText, t } from "../i18n.js";

function formatRate(value) {
  return value === null || value === undefined ? "—" : Number(value).toFixed(2);
}

function PlayerRows({ entries, valueText, detailText, onSelectPlayer, lang = "en" }) {
  return (
    <ol className="top-player-list">
      {entries.map((entry, index) => (
        <li key={entry.name}>
          <button
            type="button"
            className="top-player-row"
            onClick={() => onSelectPlayer?.(entry.name)}
            aria-label={t(lang, "player.viewAria", { name: entry.name })}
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

export default function TopPlayersCard({ onSelectPlayer, initialData = null, lang = "en" }) {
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
        if (alive) setError({ key: "top.error" });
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
    <section className="card top-players-card" aria-label={t(lang, "top.title")}>
      <h2>{t(lang, "top.title")}</h2>
      {data === null && !error && (
        <p className="muted top-players-note" aria-busy="true">{t(lang, "top.loading")}</p>
      )}
      {error && data === null && (
        <p className="top-players-error" role="alert">{messageText(lang, error)}</p>
      )}
      {empty && (
        <p className="muted top-players-note">
          {t(lang, "top.empty")}
        </p>
      )}
      {data !== null && !empty && (
        <>
          <h3 className="top-players-subtitle">{t(lang, "top.scorers")}</h3>
          {topScorers.length === 0 && (
            <p className="muted top-players-note">{t(lang, "top.noRuns")}</p>
          )}
          {topScorers.length > 0 && (
            <PlayerRows
              entries={topScorers}
              valueText={(entry) => t(lang, "top.runs", { runs: entry.runs })}
              detailText={(entry) => t(lang, "top.sr", { rate: formatRate(entry.strikeRate) })}
              onSelectPlayer={onSelectPlayer}
              lang={lang}
            />
          )}
          <h3 className="top-players-subtitle">{t(lang, "top.wicketTakers")}</h3>
          {topWicketTakers.length === 0 && (
            <p className="muted top-players-note">{t(lang, "top.noWickets")}</p>
          )}
          {topWicketTakers.length > 0 && (
            <PlayerRows
              entries={topWicketTakers}
              valueText={(entry) => t(lang, entry.wickets === 1 ? "top.wicketOne" : "top.wickets", { count: entry.wickets })}
              detailText={(entry) => t(lang, "top.econ", { rate: formatRate(entry.economy) })}
              onSelectPlayer={onSelectPlayer}
              lang={lang}
            />
          )}
          {error && <p className="top-players-error" role="alert">{messageText(lang, error)}</p>}
        </>
      )}
    </section>
  );
}
