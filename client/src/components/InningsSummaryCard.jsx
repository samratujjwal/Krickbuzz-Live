import { useEffect, useState } from "react";
import { inningsLabel as inningsText, messageText, t } from "../i18n.js";

export function mergeSummaryList(apiSummaries, liveSummary, match) {
  const byKey = new Map();
  for (const summary of Array.isArray(apiSummaries) ? apiSummaries : []) {
    if (summary) byKey.set(`${summary.matchNumber}:${summary.innings}`, summary);
  }
  if (
    liveSummary &&
    match &&
    (liveSummary.matchNumber === match.matchNumber ||
      (liveSummary.matchNumber === match.matchNumber - 1 &&
        match.innings === 1 &&
        (match.status === "innings_break" || match.status === "completed")))
  ) {
    byKey.set(`${liveSummary.matchNumber}:${liveSummary.innings}`, liveSummary);
  }
  return [...byKey.values()].sort(
    (a, b) => a.matchNumber - b.matchNumber || a.innings - b.innings
  );
}

function scoreText(summary, lang) {
  return t(lang, "summary.earlierLine", {
    innings: inningsText(lang, summary.innings),
    code: summary.teamCode,
    runs: summary.score.runs,
    wickets: summary.score.wickets,
    overs: summary.score.overs
  });
}

export function highlightText(summary, highlight, lang) {
  if (lang === "hi" && summary && Array.isArray(summary.highlightsHi)) {
    const hindi = summary.highlightsHi.find((entry) => entry && entry.kind === highlight.kind);
    if (hindi && hindi.text) return hindi.text;
  }
  return highlight.text;
}

export default function InningsSummaryCard({ matchId, match, liveSummary = null, lang = "en" }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const status = match ? match.status : "";
  const matchNumber = match ? match.matchNumber : null;
  const innings = match ? match.innings : null;

  useEffect(() => {
    if (!matchId) return undefined;
    let alive = true;
    async function load() {
      try {
        const res = await fetch(`/api/matches/${matchId}/summary`);
        if (!res.ok) throw new Error("summary unavailable");
        const next = await res.json();
        if (!alive) return;
        setData(next);
        setError("");
      } catch {
        if (alive) setError({ key: "summary.error" });
      }
    }
    load();
    const timer = setInterval(load, 15000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [matchId, status, matchNumber, innings]);

  const summaries = mergeSummaryList(
    data && data.matchId === matchId ? data.summaries : [],
    liveSummary && liveSummary.matchId === matchId ? liveSummary : null,
    match
  );
  const latest = summaries.length ? summaries[summaries.length - 1] : null;
  const earlier = summaries.slice(0, -1);
  const atBreak = status === "innings_break" || status === "completed";

  if (!latest && !atBreak) return null;

  return (
    <section className="card summary-card" aria-label={t(lang, "summary.title")}>
      <div className="summary-head">
        <h2>{t(lang, "summary.title")}</h2>
        {latest && (
          <span className="summary-source">
            {t(lang, latest.source === "llm" ? "summary.ai" : "summary.template")}
          </span>
        )}
      </div>
      {!latest && data === null && !error && (
        <p className="muted summary-note" aria-busy="true">{t(lang, "summary.loading")}</p>
      )}
      {!latest && error && (
        <p className="summary-error" role="alert">{messageText(lang, error)}</p>
      )}
      {!latest && data !== null && !error && (
        <p className="muted summary-note">{t(lang, "summary.preparing")}</p>
      )}
      <div aria-live="polite" aria-atomic="true">
        {latest && (
          <div key={`${latest.matchNumber}:${latest.innings}`}>
            <p className="summary-score">
              <span className="summary-team">{latest.teamCode}</span>
              <span className="summary-runs">
                {latest.score.runs}/{latest.score.wickets}
              </span>
              <span className="summary-overs">
                {t(lang, "summary.oversLine", { overs: latest.score.overs, innings: inningsText(lang, latest.innings) })}
              </span>
            </p>
            <ol className="summary-highlights" lang={lang === "hi" ? "hi" : "en"}>
              {latest.highlights.map((highlight) => (
                <li key={highlight.kind}>{highlightText(latest, highlight, lang)}</li>
              ))}
            </ol>
            <div className="summary-lines">
              {latest.topScorer && (
                <p>
                  <span className="summary-line-label">{t(lang, "summary.topScorer")}</span>
                  <span>
                    {t(lang, "summary.topScorerLine", {
                      name: latest.topScorer.name,
                      runs: latest.topScorer.runs,
                      balls: latest.topScorer.balls,
                      fours: latest.topScorer.fours,
                      foursLabel: t(lang, latest.topScorer.fours === 1 ? "unit.four" : "unit.fours"),
                      sixes: latest.topScorer.sixes,
                      sixesLabel: t(lang, latest.topScorer.sixes === 1 ? "unit.six" : "unit.sixes")
                    })}
                  </span>
                </p>
              )}
              {latest.bestBowler && (
                <p>
                  <span className="summary-line-label">{t(lang, "summary.bestBowler")}</span>
                  <span>
                    {t(lang, "summary.bestBowlerLine", {
                      name: latest.bestBowler.name,
                      wickets: latest.bestBowler.wickets,
                      runs: latest.bestBowler.runsConceded,
                      overs: latest.bestBowler.overs
                    })}
                  </span>
                </p>
              )}
              {latest.turningPointOver && (
                <p>
                  <span className="summary-line-label">{t(lang, "summary.turningPoint")}</span>
                  <span>
                    {t(lang, "summary.turningLine", {
                      over: latest.turningPointOver.over,
                      runs: latest.turningPointOver.runs,
                      runsLabel: t(lang, latest.turningPointOver.runs === 1 ? "unit.run" : "unit.runs"),
                      wickets: latest.turningPointOver.wickets,
                      wicketsLabel: t(lang, latest.turningPointOver.wickets === 1 ? "unit.wicket" : "unit.wickets")
                    })}
                    {latest.turningPointOver.bowler ? t(lang, "summary.turningBowler", { bowler: latest.turningPointOver.bowler }) : ""}
                  </span>
                </p>
              )}
            </div>
            {earlier.length > 0 && (
              <p className="summary-earlier">
                {earlier.map((summary) => (
                  <span key={`${summary.matchNumber}:${summary.innings}`}>
                    {scoreText(summary, lang)}
                  </span>
                ))}
              </p>
            )}
          </div>
        )}
      </div>
      {latest && error && (
        <p className="summary-error" role="alert">{messageText(lang, error)}</p>
      )}
    </section>
  );
}
