import { useCallback, useEffect, useRef, useState } from "react";
import { inningsLabel as inningsText, messageText, t } from "../i18n.js";

export const SCORECARD_REFRESH_MS = 4000;

export function formatRate(value) {
  return value === null || value === undefined ? "-" : Number(value).toFixed(2);
}

export function extrasLine(extras, lang = "en") {
  if (!extras) return t(lang, "scorecard.extras", { total: 0 });
  const parts = [];
  if (extras.wideCount) parts.push(`wd ${extras.wides}`);
  if (extras.noBallCount) parts.push(`nb ${extras.noBalls}`);
  if (extras.byes) parts.push(`b ${extras.byes}`);
  if (extras.legByes) parts.push(`lb ${extras.legByes}`);
  return parts.length
    ? t(lang, "scorecard.extrasDetail", { total: extras.total, parts: parts.join(", ") })
    : t(lang, "scorecard.extras", { total: extras.total });
}

export function fallOfWicketsLine(fallOfWickets, lang = "en") {
  if (!fallOfWickets || fallOfWickets.length === 0) return "";
  return fallOfWickets
    .map((entry) => t(lang, "scorecard.fowEntry", {
      wicket: entry.wicket,
      score: entry.score,
      batter: entry.batter,
      over: entry.over
    }))
    .join(", ");
}

export function ScorecardCard({ stats, selectedInnings, onSelectInnings, loading, error, onRetry, lang = "en" }) {
  const inningsList = stats && Array.isArray(stats.innings) ? stats.innings : [];
  const active = inningsList.find((entry) => entry.innings === selectedInnings) || inningsList[0] || null;
  return (
    <section className="card scorecard-card" aria-label={t(lang, "scorecard.title")}>
      <div className="scorecard-head">
        <h2>{t(lang, "scorecard.title")}</h2>
        {inningsList.length > 0 && (
          <div className="scorecard-switch" role="group" aria-label={t(lang, "scorecard.chooseInnings")}>
            {inningsList.map((entry) => (
              <button
                key={entry.innings}
                type="button"
                className={`scorecard-switch-btn${active && entry.innings === active.innings ? " selected" : ""}`}
                aria-pressed={Boolean(active && entry.innings === active.innings)}
                onClick={() => onSelectInnings(entry.innings)}
              >
                <span className="scorecard-switch-label">{inningsText(lang, entry.innings)}</span>
                <span className="scorecard-switch-score">
                  {entry.battingTeam.code} {entry.total.runs}/{entry.total.wickets}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
      {loading && !stats && (
        <p className="muted scorecard-note" aria-busy="true">{t(lang, "scorecard.loading")}</p>
      )}
      {error && !stats && (
        <div className="scorecard-error" role="alert">
          <p>{messageText(lang, error)}</p>
          {onRetry && (
            <button type="button" className="scorecard-retry-btn" onClick={onRetry}>
              {t(lang, "common.retry")}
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
              {t(lang, "scorecard.oversLine", { overs: active.total.overs })}
              {active.total.runRate !== null && t(lang, "scorecard.rr", { rate: formatRate(active.total.runRate) })}
              {active.target ? t(lang, "scorecard.target", { target: active.target }) : ""}
            </span>
          </p>
          {active.batting.length === 0 ? (
            <p className="muted scorecard-note">
              {t(lang, active.innings === 2
                ? "scorecard.secondNotStarted"
                : "scorecard.notStarted")}
            </p>
          ) : (
            <div className="scorecard-scroll">
              <table className="scorecard-table batting-table">
                <caption className="sr-only">
                  {t(lang, "scorecard.battingCaption", { team: active.battingTeam.name, innings: inningsText(lang, active.innings) })}
                </caption>
                <thead>
                  <tr>
                    <th scope="col" className="scorecard-name-col">{t(lang, "scorecard.colBatter")}</th>
                    <th scope="col">{t(lang, "scorecard.colRuns")}</th>
                    <th scope="col">{t(lang, "scorecard.colBalls")}</th>
                    <th scope="col">{t(lang, "scorecard.colFours")}</th>
                    <th scope="col">{t(lang, "scorecard.colSixes")}</th>
                    <th scope="col">{t(lang, "scorecard.colSr")}</th>
                  </tr>
                </thead>
                <tbody>
                  {active.batting.map((row) => (
                    <tr key={row.name}>
                      <th scope="row" className="scorecard-name-col">
                        <span className="scorecard-batter">
                          {row.name}
                          {row.notOut && <span aria-label={t(lang, "scorecard.notOutAria")}>*</span>}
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
          <p className="scorecard-extras">{extrasLine(active.extras, lang)}</p>
          {active.didNotBat.length > 0 && (
            <p className="scorecard-dnb">
              <span className="scorecard-dnb-label">{t(lang, "scorecard.didNotBat")}</span>{" "}
              {active.didNotBat.join(", ")}
            </p>
          )}
          {active.fallOfWickets.length > 0 && (
            <p className="scorecard-fow">
              <span className="scorecard-dnb-label">{t(lang, "scorecard.fallOfWickets")}</span>{" "}
              {fallOfWicketsLine(active.fallOfWickets, lang)}
            </p>
          )}
          {active.bowling.length > 0 && (
            <div className="scorecard-scroll">
              <table className="scorecard-table bowling-table">
                <caption className="sr-only">
                  {t(lang, "scorecard.bowlingCaption", { team: active.bowlingTeam.name, innings: inningsText(lang, active.innings) })}
                </caption>
                <thead>
                  <tr>
                    <th scope="col" className="scorecard-name-col">{t(lang, "scorecard.colBowler")}</th>
                    <th scope="col">{t(lang, "scorecard.colOvers")}</th>
                    <th scope="col">{t(lang, "scorecard.colMaidens")}</th>
                    <th scope="col">{t(lang, "scorecard.colRuns")}</th>
                    <th scope="col">{t(lang, "scorecard.colWickets")}</th>
                    <th scope="col">{t(lang, "scorecard.colEcon")}</th>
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
              {messageText(lang, error)}
            </p>
          )}
        </>
      )}
    </section>
  );
}

export default function ScorecardView({ matchId, match, balls, lang = "en" }) {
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
      setError({ key: "scorecard.error" });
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
      lang={lang}
    />
  );
}
