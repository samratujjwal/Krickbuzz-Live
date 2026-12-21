import { useCallback, useEffect, useRef, useState } from "react";
import PredictCard, { predictionTarget } from "./components/PredictCard.jsx";
import Leaderboard from "./components/Leaderboard.jsx";
import ChatPanel from "./components/ChatPanel.jsx";
import LoginSheet from "./components/LoginSheet.jsx";
import AskPanel from "./components/AskPanel.jsx";
import AdminControls from "./components/AdminControls.jsx";

const TOKEN_KEY = "krikbuzz_token";
const USER_KEY = "krikbuzz_user";

function storedUser() {
  try {
    return JSON.parse(localStorage.getItem(USER_KEY) || "null");
  } catch {
    return null;
  }
}

export default function App() {
  const [match, setMatch] = useState(null);
  const [balls, setBalls] = useState([]);
  const [error, setError] = useState("");
  const [connected, setConnected] = useState(false);
  const [user, setUser] = useState(storedUser);
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_KEY) || "");
  const [loginOpen, setLoginOpen] = useState(false);
  const [leaderboard, setLeaderboard] = useState([]);
  const [me, setMe] = useState(null);
  const [myPrediction, setMyPrediction] = useState(null);
  const [predictBusy, setPredictBusy] = useState(false);
  const [predictMessage, setPredictMessage] = useState("");
  const [liveMessages, setLiveMessages] = useState([]);
  const [announcement, setAnnouncement] = useState("");
  const lastSeq = useRef(0);
  const liveRef = useRef(false);
  const tokenRef = useRef(token);
  tokenRef.current = token;

  const authHeaders = useCallback(() => (
    tokenRef.current ? { Authorization: `Bearer ${tokenRef.current}` } : {}
  ), []);

  const fetchLeaderboard = useCallback(async () => {
    try {
      const res = await fetch("/api/matches/demo/leaderboard", { headers: authHeaders() });
      if (!res.ok) return;
      const data = await res.json();
      setLeaderboard(data.leaderboard || []);
      setMe(data.me || null);
    } catch {}
  }, [authHeaders]);

  const fetchMyPrediction = useCallback(async () => {
    if (!tokenRef.current) {
      setMyPrediction(null);
      return;
    }
    try {
      const res = await fetch("/api/matches/demo/predictions/me", { headers: authHeaders() });
      if (!res.ok) return;
      const data = await res.json();
      setMyPrediction({
        next: data.currentPrediction,
        active: data.activePrediction,
        lastResult: data.lastResult,
        points: data.points,
        rank: data.rank
      });
      if (data.me) setMe(data.me);
    } catch {}
  }, [authHeaders]);

  useEffect(() => {
    fetchLeaderboard();
    fetchMyPrediction();
  }, [fetchLeaderboard, fetchMyPrediction, token]);

  useEffect(() => {
    if (!token) return;
    let alive = true;
    fetch("/api/auth/me", { headers: { Authorization: `Bearer ${token}` } })
      .then((res) => {
        if (!res.ok) throw new Error("session expired");
        return res.json();
      })
      .then((data) => {
        if (alive && data.user) {
          setUser(data.user);
          localStorage.setItem(USER_KEY, JSON.stringify(data.user));
        }
      })
      .catch(() => {
        if (!alive) return;
        setUser(null);
        setToken("");
        localStorage.removeItem(TOKEN_KEY);
        localStorage.removeItem(USER_KEY);
      });
    return () => {
      alive = false;
    };
  }, [token]);

  useEffect(() => {
    let alive = true;
    let socket = null;
    let reconnectTimer = null;
    let retryMs = 1000;

    function applyBall(ball) {
      if (ball.seq <= lastSeq.current) return;
      const gap = lastSeq.current > 0 && ball.seq > lastSeq.current + 1;
      lastSeq.current = ball.seq;
      if (liveRef.current && ball.scoreAfter) {
        const legalBalls = ball.scoreAfter.legalBalls;
        const overDone = ball.legal && legalBalls > 0 && legalBalls % 6 === 0;
        if (ball.wicket || overDone) {
          const overs = `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
          setAnnouncement(
            `${ball.wicket ? `Wicket. ${ball.batter} is out. ` : ""}` +
            `Score ${ball.scoreAfter.runs} for ${ball.scoreAfter.wickets} after ${overs} overs.`
          );
        }
      }
      setBalls((current) => [ball, ...current.filter((item) => item.seq !== ball.seq)].slice(0, 50));
      if (ball.match) setMatch(ball.match);
      if (gap) {
        fetch("/api/matches/demo/balls")
          .then((res) => res.json())
          .then((data) => { if (alive && data.balls) setBalls([...data.balls].reverse()); })
          .catch(() => {});
      }
    }

    async function load() {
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
      lastSeq.current = ballsData.balls.length
        ? ballsData.balls[ballsData.balls.length - 1].seq
        : matchData.match.currentSeq || 0;
      setError("");
    }

    function connect() {
      if (!alive) return;
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      socket = new WebSocket(`${protocol}//${window.location.host}/ws?matchId=demo&since=${lastSeq.current}`);
      socket.onopen = () => {
        retryMs = 1000;
        if (alive) {
          setConnected(true);
          setError("");
        }
      };
      socket.onmessage = (event) => {
        let message;
        try {
          message = JSON.parse(event.data);
        } catch {
          return;
        }
        if (message.type === "ball") applyBall(message);
        if (message.type === "commentary_update") {
          const update = message.ball || message;
          const seq = update.seq;
          if (seq && update.commentary) {
            setBalls((current) =>
              current.map((ball) =>
                ball.seq === seq
                  ? {
                      ...ball,
                      commentary: update.commentary,
                      commentarySource: update.commentarySource || "llm"
                    }
                  : ball
              )
            );
          }
        }
        if (message.type === "leaderboard" && message.leaderboard) {
          setLeaderboard(message.leaderboard);
          fetchLeaderboard();
        }
        if (message.type === "prediction_scored") {
          fetchMyPrediction();
          fetchLeaderboard();
        }
        if (message.type === "chat" && message.message) {
          setLiveMessages((current) => [
            ...current.filter((item) => item.id !== message.message.id),
            message.message
          ].slice(-50));
        }
        if (message.type === "caught_up") {
          liveRef.current = true;
          fetch("/api/matches/demo")
            .then((res) => res.json())
            .then((data) => { if (alive && data.match) setMatch(data.match); })
            .catch(() => {});
          fetchMyPrediction();
        }
        if (message.type === "snapshot" && message.match) {
          liveRef.current = true;
          lastSeq.current = message.seq || 0;
          setMatch(message.match);
          fetch("/api/matches/demo/balls")
            .then((res) => res.json())
            .then((data) => { if (alive && data.balls) setBalls([...data.balls].reverse()); })
            .catch(() => {});
          fetchMyPrediction();
        }
      };
      socket.onclose = () => {
        if (!alive) return;
        liveRef.current = false;
        setConnected(false);
        setError("Connection dropped. Reconnecting and replaying missed balls...");
        reconnectTimer = setTimeout(connect, retryMs);
        retryMs = Math.min(retryMs * 2, 5000);
      };
      socket.onerror = () => socket.close();
    }

    function start() {
      load()
        .then(connect)
        .catch(() => {
          if (!alive) return;
          setError("Live feed is reconnecting.");
          reconnectTimer = setTimeout(start, 3000);
        });
    }
    start();

    return () => {
      alive = false;
      clearTimeout(reconnectTimer);
      if (socket) socket.close();
    };
  }, [fetchLeaderboard, fetchMyPrediction]);

  function handleLogin(nextUser, nextToken) {
    setUser(nextUser);
    setToken(nextToken);
    localStorage.setItem(TOKEN_KEY, nextToken);
    localStorage.setItem(USER_KEY, JSON.stringify(nextUser));
    setLoginOpen(false);
  }

  function handleLogout() {
    setUser(null);
    setToken("");
    setMyPrediction(null);
    setMe(null);
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  }

  async function handlePredict(bucket) {
    if (!user || !token) {
      setLoginOpen(true);
      return;
    }
    if (!match || predictBusy) return;
    const target = predictionTarget(match);
    setPredictBusy(true);
    setPredictMessage("");
    try {
      const res = await fetch("/api/matches/demo/predictions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ innings: target.innings, over: target.over, bucket })
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 201 && data.prediction) {
        setMyPrediction((current) => ({ ...(current || {}), next: data.prediction }));
        setPredictMessage(`Prediction locked: ${bucket} runs in over ${target.over}.`);
      } else if (res.status === 409) {
        setPredictMessage("You have already predicted this over.");
        fetchMyPrediction();
      } else if (res.status === 423) {
        setPredictMessage(data.error?.message || "That over is already locked.");
        fetchMyPrediction();
      } else if (res.status === 401) {
        handleLogout();
        setLoginOpen(true);
      } else {
        setPredictMessage(data.error?.message || "Prediction could not be saved. Try again.");
      }
    } catch {
      setPredictMessage("Prediction could not be saved. Check your connection.");
    } finally {
      setPredictBusy(false);
    }
  }

  const currentOver = match ? Math.floor(match.score.legalBalls / 6) + 1 : 1;
  const currentOverRuns = match
    ? balls
        .filter((ball) =>
          ball.matchNumber === match.matchNumber &&
          ball.innings === match.innings &&
          ball.over === currentOver)
        .reduce((sum, ball) => sum + ball.runs, 0)
    : 0;

  return (
    <main className="shell">
      <header className="topbar">
        <div className="brand">Krikbuzz Live</div>
        <div className="topbar-actions">
          <div className={`live${connected ? "" : " reconnecting"}`}><span className="dot" />{connected ? "LIVE" : "RECONNECTING"}</div>
          {user ? (
            <>
              <span className="topbar-user">{user.name}</span>
              <button type="button" className="topbar-btn" onClick={handleLogout}>Sign out</button>
            </>
          ) : (
            <button type="button" className="topbar-btn primary" onClick={() => setLoginOpen(true)}>Sign in</button>
          )}
        </div>
      </header>
      <div className="sr-only" aria-live="polite" role="status">{announcement}</div>
      {!match && !error && (
        <section className="skeleton-wrap" aria-busy="true" aria-label="Loading live match">
          <div className="card skeleton-card">
            <div className="skeleton-line short" />
            <div className="skeleton-score" />
            <div className="skeleton-line" />
            <div className="skeleton-line" />
          </div>
          <div className="card skeleton-card">
            <div className="skeleton-line short" />
            <div className="skeleton-line" />
            <div className="skeleton-line" />
            <div className="skeleton-line" />
            <div className="skeleton-line" />
          </div>
          <p className="sr-only">Loading live match...</p>
        </section>
      )}
      {error && <section className="card error" role="alert">{error}</section>}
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
            <div className="column">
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
              <PredictCard
                match={match}
                user={user}
                token={token}
                leaderboard={leaderboard}
                myPrediction={myPrediction}
                onPredict={handlePredict}
                currentOverRuns={currentOverRuns}
                busy={predictBusy}
                message={predictMessage}
              />
              {user?.role === "admin" && (
                <AdminControls matchId="demo" token={token} />
              )}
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
                  <div className="ball-body">
                    <p>{ball.commentary}</p>
                    <span className="commentary-source">
                      {ball.commentarySource === "llm" ? "AI commentary" : "Template commentary"}
                    </span>
                  </div>
                </article>
              ))}
            </div>
            <div className="column">
              <Leaderboard leaderboard={leaderboard} user={user} me={me} />
              <section className="card ask-card" aria-label="Ask the match">
                <h2>Ask the match</h2>
                <AskPanel
                  matchId="demo"
                  user={user}
                  token={token}
                  onSignIn={() => setLoginOpen(true)}
                />
              </section>
              <section className="card chat-card" aria-label="Fan chat">
                <h2>Fan chat</h2>
                <ChatPanel
                  matchId="demo"
                  user={user}
                  token={token}
                  liveMessages={liveMessages}
                  onSignIn={() => setLoginOpen(true)}
                />
              </section>
            </div>
          </section>
        </>
      )}
      <LoginSheet
        open={loginOpen}
        onClose={() => setLoginOpen(false)}
        onLogin={handleLogin}
      />
    </main>
  );
}
