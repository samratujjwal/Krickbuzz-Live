import { useEffect, useState } from "react";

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

function inningsLabel(innings) {
  return innings === 1 ? "1st innings" : "2nd innings";
}

function scoreText(summary) {
  return `${summary.teamCode} ${summary.score.runs}/${summary.score.wickets} (${summary.score.overs} ov)`;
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
        if (alive) setError("Innings summary could not load. Retrying shortly.");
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
    <section className="card summary-card" aria-label="Innings summary">
      <div className="summary-head">
        <h2>Innings summary</h2>
        {latest && (
          <span className="summary-source">
            {latest.source === "llm" ? "AI summary" : "Template summary"}
          </span>
        )}
      </div>
      {!latest && data === null && !error && (
        <p className="muted summary-note" aria-busy="true">Loading innings summary...</p>
      )}
      {!latest && error && (
        <p className="summary-error" role="alert">{error}</p>
      )}
      {!latest && data !== null && !error && (
        <p className="muted summary-note">The innings summary is being prepared.</p>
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
                {latest.score.overs} ov · {inningsLabel(latest.innings)}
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
                  <span className="summary-line-label">Top scorer</span>
                  <span>
                    {latest.topScorer.name} {latest.topScorer.runs} off {latest.topScorer.balls}
                    {" "}({latest.topScorer.fours} {latest.topScorer.fours === 1 ? "four" : "fours"},
                    {" "}{latest.topScorer.sixes} {latest.topScorer.sixes === 1 ? "six" : "sixes"})
                  </span>
                </p>
              )}
              {latest.bestBowler && (
                <p>
                  <span className="summary-line-label">Best bowler</span>
                  <span>
                    {latest.bestBowler.name} {latest.bestBowler.wickets}/{latest.bestBowler.runsConceded}
                    {" "}in {latest.bestBowler.overs} overs
                  </span>
                </p>
              )}
              {latest.turningPointOver && (
                <p>
                  <span className="summary-line-label">Turning point</span>
                  <span>
                    Over {latest.turningPointOver.over}: {latest.turningPointOver.runs}
                    {" "}{latest.turningPointOver.runs === 1 ? "run" : "runs"},
                    {" "}{latest.turningPointOver.wickets}
                    {" "}{latest.turningPointOver.wickets === 1 ? "wicket" : "wickets"}
                    {latest.turningPointOver.bowler ? `, ${latest.turningPointOver.bowler} bowling` : ""}
                  </span>
                </p>
              )}
            </div>
            {earlier.length > 0 && (
              <p className="summary-earlier">
                {earlier.map((summary) => (
                  <span key={`${summary.matchNumber}:${summary.innings}`}>
                    {inningsLabel(summary.innings)}: {scoreText(summary)}
                  </span>
                ))}
              </p>
            )}
          </div>
        )}
      </div>
      {latest && error && (
        <p className="summary-error" role="alert">{error}</p>
      )}
    </section>
  );
}
