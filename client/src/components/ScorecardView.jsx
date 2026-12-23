import { useCallback, useEffect, useRef, useState } from "react";

export const SCORECARD_REFRESH_MS = 4000;

export function formatRate(value) {
  return value === null || value === undefined ? "-" : Number(value).toFixed(2);
}

export function extrasLine(extras) {
  if (!extras) return "Extras 0";
  const parts = [];
  if (extras.wideCount) parts.push(`wd ${extras.wides}`);
  if (extras.noBallCount) parts.push(`nb ${extras.noBalls}`);
  if (extras.byes) parts.push(`b ${extras.byes}`);
  if (extras.legByes) parts.push(`lb ${extras.legByes}`);
  return parts.length ? `Extras ${extras.total} (${parts.join(", ")})` : `Extras ${extras.total}`;
}

export function fallOfWicketsLine(fallOfWickets) {
  if (!fallOfWickets || fallOfWickets.length === 0) return "";
  return fallOfWickets
    .map((entry) => `${entry.wicket}-${entry.score} (${entry.batter}, ${entry.over} ov)`)
    .join(", ");
}

function inningsLabel(innings) {
  return innings.innings === 1 ? "1st innings" : "2nd innings";
}

export function ScorecardCard({ stats, selectedInnings, onSelectInnings, loading, error, onRetry }) {
  const inningsList = stats && Array.isArray(stats.innings) ? stats.innings : [];
  const active = inningsList.find((entry) => entry.innings === selectedInnings) || inningsList[0] || null;
  return (
    <section className="card scorecard-card" aria-label="Scorecard">
      <div className="scorecard-head">
        <h2>Scorecard</h2>
        {inningsList.length > 0 && (
          <div className="scorecard-switch" role="group" aria-label="Choose innings">
            {inningsList.map((entry) => (
              <button
                key={entry.innings}
                type="button"
                className={`scorecard-switch-btn${active && entry.innings === active.innings ? " selected" : ""}`}
                aria-pressed={Boolean(active && entry.innings === active.innings)}
                onClick={() => onSelectInnings(entry.innings)}
              >
                <span className="scorecard-switch-label">{inningsLabel(entry)}</span>
                <span className="scorecard-switch-score">
                  {entry.battingTeam.code} {entry.total.runs}/{entry.total.wickets}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
      {loading && !stats && (
        <p className="muted scorecard-note" aria-busy="true">Loading scorecard...</p>
      )}
      {error && !stats && (
        <div className="scorecard-error" role="alert">
          <p>{error}</p>
          {onRetry && (
            <button type="button" className="scorecard-retry-btn" onClick={onRetry}>
              Retry
            </button>
          )}
        </div>
      )}
      {active && (
        <>
          <p className="scorecard-summary">
            <span className="scorecard-team">{active.battingTeam.name}</span>
            <span className="scorecard-total">
              {active.total.runs}/{active.total.wickets}
            </span>
            <span className="scorecard-overs">
              {active.total.overs} ov
              {active.total.runRate !== null && ` · RR ${formatRate(active.total.runRate)}`}
              {active.target ? ` · Target ${active.target}` : ""}
            </span>
          </p>
          {active.batting.length === 0 ? (
            <p className="muted scorecard-note">
              {active.innings === 2
                ? "Second innings has not started yet."
                : "Innings has not started yet."}
            </p>
          ) : (
            <div className="scorecard-scroll">
              <table className="scorecard-table batting-table">
                <caption className="sr-only">
                  {active.battingTeam.name} batting, {inningsLabel(active)}
                </caption>
                <thead>
                  <tr>
                    <th scope="col" className="scorecard-name-col">Batter</th>
                    <th scope="col">R</th>
                    <th scope="col">B</th>
                    <th scope="col">4s</th>
                    <th scope="col">6s</th>
                    <th scope="col">SR</th>
                  </tr>
                </thead>
                <tbody>
                  {active.batting.map((row) => (
                    <tr key={row.name}>
                      <th scope="row" className="scorecard-name-col">
                        <span className="scorecard-batter">
                          {row.name}
                          {row.notOut && <span aria-label="not out">*</span>}
                        </span>
                        <span className="scorecard-dismissal">{row.dismissal}</span>
                      </th>
                      <td className="scorecard-runs">{row.runs}</td>
                      <td>{row.balls}</td>
                      <td>{row.fours}</td>
                      <td>{row.sixes}</td>
                      <td>{formatRate(row.strikeRate)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="scorecard-extras">{extrasLine(active.extras)}</p>
          {active.didNotBat.length > 0 && (
            <p className="scorecard-dnb">
              <span className="scorecard-dnb-label">Did not bat:</span>{" "}
              {active.didNotBat.join(", ")}
            </p>
          )}
          {active.fallOfWickets.length > 0 && (
            <p className="scorecard-fow">
              <span className="scorecard-dnb-label">Fall of wickets:</span>{" "}
              {fallOfWicketsLine(active.fallOfWickets)}
            </p>
          )}
          {active.bowling.length > 0 && (
            <div className="scorecard-scroll">
              <table className="scorecard-table bowling-table">
                <caption className="sr-only">
                  {active.bowlingTeam.name} bowling, {inningsLabel(active)}
                </caption>
                <thead>
                  <tr>
                    <th scope="col" className="scorecard-name-col">Bowler</th>
                    <th scope="col">O</th>
                    <th scope="col">M</th>
                    <th scope="col">R</th>
                    <th scope="col">W</th>
                    <th scope="col">Econ</th>
                  </tr>
                </thead>
                <tbody>
                  {active.bowling.map((row) => (
                    <tr key={row.name}>
                      <th scope="row" className="scorecard-name-col">
                        <span className="scorecard-batter">{row.name}</span>
                      </th>
                      <td>{row.overs}</td>
                      <td>{row.maidens}</td>
                      <td>{row.runs}</td>
                      <td className="scorecard-runs">{row.wickets}</td>
                      <td>{formatRate(row.economy)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {error && (
            <p className="scorecard-stale" role="alert">
              {error}
            </p>
          )}
        </>
      )}
    </section>
  );
}

export default function ScorecardView({ matchId, match, balls }) {
  const [stats, setStats] = useState(null);
  const [error, setError] = useState("");
  const [selectedInnings, setSelectedInnings] = useState(match ? match.innings : 1);
  const userPickedRef = useRef(false);
  const lastFetchRef = useRef(0);
  const timerRef = useRef(null);
  const matchNumber = match ? match.matchNumber : null;
  const currentInnings = match ? match.innings : 1;
  const latestSeq = balls && balls.length ? balls[0].seq : 0;

  const load = useCallback(async () => {
    lastFetchRef.current = Date.now();
    try {
      const res = await fetch(`/api/matches/${matchId}/stats`);
      if (!res.ok) throw new Error("scorecard unavailable");
      const data = await res.json();
      setStats(data);
      setError("");
      if (!userPickedRef.current && data.currentInnings) {
        setSelectedInnings(data.currentInnings);
      }
    } catch {
      setError("Scorecard could not load. It will retry as balls arrive.");
    }
  }, [matchId]);

  useEffect(() => {
    userPickedRef.current = false;
    setStats(null);
    setError("");
    load();
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [load, matchNumber]);

  useEffect(() => {
    if (!latestSeq) return undefined;
    const wait = SCORECARD_REFRESH_MS - (Date.now() - lastFetchRef.current);
    if (wait <= 0) {
      load();
      return undefined;
    }
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(load, wait);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [latestSeq, load]);

  useEffect(() => {
    if (!userPickedRef.current) setSelectedInnings(currentInnings);
  }, [currentInnings]);

  function chooseInnings(innings) {
    userPickedRef.current = true;
    setSelectedInnings(innings);
  }

  return (
    <ScorecardCard
      stats={stats}
      selectedInnings={selectedInnings}
      onSelectInnings={chooseInnings}
      loading={!stats && !error}
      error={error}
      onRetry={load}
    />
  );
}
