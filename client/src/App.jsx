import { useEffect, useState } from "react";

export default function App() {
  const [match, setMatch] = useState(null);
  const [balls, setBalls] = useState([]);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    async function load() {
      try {
        const [matchRes, ballsRes] = await Promise.all([
          fetch("/api/matches/demo"),
          fetch("/api/matches/demo/balls")
        ]);
        if (!matchRes.ok || !ballsRes.ok) throw new Error("API unavailable");
        const matchData = await matchRes.json();
        const ballsData = await ballsRes.json();
        if (!alive) return;
        setMatch(matchData.match);
        setBalls([...ballsData.balls].reverse());
        setError("");
      } catch {
        if (alive) setError("Live feed is reconnecting.");
      }
    }
    load();
    const timer = setInterval(load, 3000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  return (
    <main className="shell">
      <header className="topbar">
        <div className="brand">Krikbuzz Live</div>
        <div className="live"><span className="dot" />LIVE</div>
      </header>
      {!match && !error && <section className="card skeleton">Loading live match...</section>}
      {error && <section className="card error">{error}</section>}
      {match && (
        <>
          <section className="match-head">
            <div>
              <h1>{match.teams[0].name} vs {match.teams[1].name}</h1>
              <p>{match.status === "innings_break" ? "Innings break" : `${match.innings === 1 ? "1st" : "2nd"} innings`} · Demo match, always live</p>
            </div>
            <strong>{match.battingTeam} {match.score.runs}/{match.score.wickets} · {match.score.overs} overs</strong>
          </section>
          <section className="grid">
            <div className="card scorebug">
              <div className="team-code">{match.battingTeam}</div>
              <div className="score">{match.score.runs}/{match.score.wickets}</div>
              <div className="overs">{match.score.overs} ov</div>
              <div className="score-meta">
                <span>CRR {match.score.crr}</span>
                <span>{match.score.target ? `Need ${match.score.runsNeeded} off ${match.score.ballsLeft}` : `Projected ${match.score.projected ?? "-"}`}</span>
              </div>
              <div className="this-over">
                {match.thisOver.length === 0 && <span className="chip empty">·</span>}
                {match.thisOver.map((chip, index) => (
                  <span key={index} className={`chip ${chip === "W" ? "wicket" : chip === "4" ? "four" : chip === "6" ? "six" : ""}`}>{chip}</span>
                ))}
              </div>
              <p className="players">{match.striker}* · {match.nonStriker}</p>
              <p className="players muted">Bowling: {match.bowler}</p>
            </div>
            <div className="card feed">
              <h2>Ball by ball</h2>
              {balls.length === 0 && <p className="muted">First ball is on its way.</p>}
              {balls.slice(0, 12).map((ball) => (
                <article className="ball" key={ball.seq}>
                  <span className="over-label">{ball.over - 1}.{ball.ballInOver}</span>
                  <span className={`chip ${ball.wicket ? "wicket" : ball.batRuns === 4 ? "four" : ball.batRuns === 6 ? "six" : ""}`}>
                    {ball.wicket ? "W" : ball.extraType === "wide" ? "wd" : ball.batRuns}
                  </span>
                  <p>{ball.commentary}</p>
                </article>
              ))}
            </div>
          </section>
        </>
      )}
    </main>
  );
}
