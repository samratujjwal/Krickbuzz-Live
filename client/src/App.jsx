import { useCallback, useEffect, useRef, useState } from "react";
import PredictCard, { predictionTarget } from "./components/PredictCard.jsx";
import Leaderboard from "./components/Leaderboard.jsx";
import ChatPanel from "./components/ChatPanel.jsx";
import LoginSheet from "./components/LoginSheet.jsx";
import AskPanel from "./components/AskPanel.jsx";
import AdminControls from "./components/AdminControls.jsx";
import MatchSwitcher from "./components/MatchSwitcher.jsx";
import PointsTable from "./components/PointsTable.jsx";
import InningsSummaryCard from "./components/InningsSummaryCard.jsx";
import PlayerProfileSheet from "./components/PlayerProfileSheet.jsx";
import TopPlayersCard from "./components/TopPlayersCard.jsx";
import ReactionBar from "./components/ReactionBar.jsx";
import ShareCardButton from "./components/ShareCardButton.jsx";
import ScorecardView from "./components/ScorecardView.jsx";
import MatchCharts from "./components/MatchCharts.jsx";
import TabBar, { parseTabHash, tabHash } from "./components/TabBar.jsx";
import ProfileView from "./components/ProfileView.jsx";
import ThemeToggle from "./components/ThemeToggle.jsx";
import { applyTheme, initialTheme, persistTheme, resolveTheme, shouldFollowSystem } from "./theme.js";
import { inningsLabel, messageText, t } from "./i18n.js";

const TOKEN_KEY = "krikbuzz_token";
const USER_KEY = "krikbuzz_user";
const LANG_KEY = "krikbuzz-lang";

function storedLang() {
  try {
    return localStorage.getItem(LANG_KEY) === "hi" ? "hi" : "en";
  } catch {
    return "en";
  }
}

function storedUser() {
  try {
    return JSON.parse(localStorage.getItem(USER_KEY) || "null");
  } catch {
    return null;
  }
}

function storedToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || "";
  } catch {
    return "";
  }
}

function safeStorage() {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

function storageSet(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {}
}

function storageRemove(key) {
  try {
    localStorage.removeItem(key);
  } catch {}
}

export default function App() {
  const [matches, setMatches] = useState([]);
  const [selectedMatchId, setSelectedMatchId] = useState("demo");
  const [match, setMatch] = useState(null);
  const [balls, setBalls] = useState([]);
  const [error, setError] = useState("");
  const [connected, setConnected] = useState(false);
  const [user, setUser] = useState(storedUser);
  const [token, setToken] = useState(storedToken);
  const [loginOpen, setLoginOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [leaderboard, setLeaderboard] = useState([]);
  const [me, setMe] = useState(null);
  const [myPrediction, setMyPrediction] = useState(null);
  const [predictBusy, setPredictBusy] = useState(false);
  const [predictMessage, setPredictMessage] = useState("");
  const [captainState, setCaptainState] = useState(null);
  const [captainBusy, setCaptainBusy] = useState(false);
  const [captainMessage, setCaptainMessage] = useState("");
  const [liveMessages, setLiveMessages] = useState([]);
  const [liveSummary, setLiveSummary] = useState(null);
  const [liveReactions, setLiveReactions] = useState(null);
  const [announcement, setAnnouncement] = useState("");
  const [lang, setLang] = useState(storedLang);
  const [theme, setTheme] = useState(() => initialTheme({
    storage: safeStorage(),
    matchMediaFn: typeof window !== "undefined" ? window.matchMedia?.bind(window) : null,
    rootTheme: typeof document !== "undefined" ? document.documentElement.dataset.theme : null
  }));
  const [selectedPlayer, setSelectedPlayer] = useState(null);
  const [activeTab, setActiveTab] = useState(() =>
    parseTabHash(typeof window !== "undefined" ? window.location.hash : "")
  );
  const lastSeqByMatch = useRef({});
  const liveRef = useRef(false);
  const tokenRef = useRef(token);
  tokenRef.current = token;
  const langRef = useRef(lang);
  langRef.current = lang;
  const selectedRef = useRef(selectedMatchId);
  selectedRef.current = selectedMatchId;

  const authHeaders = useCallback(() => (
    tokenRef.current ? { Authorization: `Bearer ${tokenRef.current}` } : {}
  ), []);

  useEffect(() => {
    applyTheme(theme, document.documentElement);
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = lang === "hi" ? "hi" : "en";
  }, [lang]);

  useEffect(() => {
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    function followSystem(event) {
      if (shouldFollowSystem(safeStorage())) {
        setTheme(resolveTheme(null, event.matches));
      }
    }
    query.addEventListener?.("change", followSystem);
    return () => query.removeEventListener?.("change", followSystem);
  }, []);

  function chooseTheme(next) {
    setTheme(next);
    persistTheme(safeStorage(), next);
  }

  useEffect(() => {
    function syncTabFromHash() {
      setActiveTab(parseTabHash(window.location.hash));
    }
    window.addEventListener("hashchange", syncTabFromHash);
    window.addEventListener("popstate", syncTabFromHash);
    return () => {
      window.removeEventListener("hashchange", syncTabFromHash);
      window.removeEventListener("popstate", syncTabFromHash);
    };
  }, []);

  function selectTab(tabId) {
    setActiveTab(tabId);
    if (window.location.hash !== tabHash(tabId)) {
      window.history.pushState(null, "", tabHash(tabId));
    }
  }

  const fetchLeaderboard = useCallback(async (matchId = selectedRef.current) => {
    try {
      const res = await fetch(`/api/matches/${matchId}/leaderboard`, { headers: authHeaders() });
      if (!res.ok) return;
      const data = await res.json();
      if (selectedRef.current !== matchId) return;
      setLeaderboard(data.leaderboard || []);
      setMe(data.me || null);
    } catch {}
  }, [authHeaders]);

  const fetchMyPrediction = useCallback(async (matchId = selectedRef.current) => {
    if (!tokenRef.current) {
      setMyPrediction(null);
      return;
    }
    try {
      const res = await fetch(`/api/matches/${matchId}/predictions/me`, { headers: authHeaders() });
      if (!res.ok) return;
      const data = await res.json();
      if (selectedRef.current !== matchId) return;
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

  const fetchCaptain = useCallback(async (matchId = selectedRef.current) => {
    setCaptainState((current) => (
      current && current.matchId === matchId
        ? { ...current, loading: true, error: "" }
        : { matchId, captain: null, squads: [], locked: false, loading: true, error: "" }
    ));
    try {
      const res = await fetch(`/api/matches/${matchId}/captain`, { headers: authHeaders() });
      if (!res.ok) throw new Error("captain unavailable");
      const data = await res.json();
      if (selectedRef.current !== matchId) return;
      setCaptainState({ ...data, loading: false, error: "" });
    } catch {
      if (selectedRef.current !== matchId) return;
      setCaptainState((current) => ({
        ...(current && current.matchId === matchId ? current : { matchId, captain: null, squads: [], locked: false }),
        loading: false,
        error: { key: "captain.loadError" }
      }));
    }
  }, [authHeaders]);

  useEffect(() => {
    fetchLeaderboard(selectedMatchId);
    fetchMyPrediction(selectedMatchId);
    fetchCaptain(selectedMatchId);
  }, [fetchLeaderboard, fetchMyPrediction, fetchCaptain, token, selectedMatchId, match?.matchNumber]);

  useEffect(() => {
    let alive = true;
    async function loadMatches() {
      try {
        const res = await fetch("/api/matches");
        if (!res.ok) return;
        const data = await res.json();
        if (!alive || !Array.isArray(data.matches) || data.matches.length === 0) return;
        setMatches(data.matches);
        if (!data.matches.some((entry) => entry.id === selectedRef.current)) {
          selectMatch(data.matches[0].id);
        }
      } catch {}
    }
    loadMatches();
    const timer = setInterval(loadMatches, 5000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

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
          storageSet(USER_KEY, JSON.stringify(data.user));
        }
      })
      .catch(() => {
        if (!alive) return;
        setUser(null);
        setToken("");
        storageRemove(TOKEN_KEY);
        storageRemove(USER_KEY);
      });
    return () => {
      alive = false;
    };
  }, [token]);

  useEffect(() => {
    const matchId = selectedMatchId;
    let alive = true;
    let socket = null;
    let reconnectTimer = null;
    let retryMs = 1000;

    function seenSeq() {
      return lastSeqByMatch.current[matchId] || 0;
    }

    function rememberSeq(seq) {
      lastSeqByMatch.current[matchId] = seq;
    }

    function mergeMatchEntry(entry) {
      setMatches((current) =>
        current.map((item) => (item.id === entry.id ? { ...item, ...entry, paused: item.paused } : item))
      );
    }

    function applyBall(ball) {
      if (ball.matchId && ball.matchId !== matchId) return;
      if (ball.seq <= seenSeq()) return;
      const gap = seenSeq() > 0 && ball.seq > seenSeq() + 1;
      rememberSeq(ball.seq);
      if (liveRef.current && ball.scoreAfter) {
        const legalBalls = ball.scoreAfter.legalBalls;
        const overDone = ball.legal && legalBalls > 0 && legalBalls % 6 === 0;
        if (ball.wicket || overDone) {
          const overs = `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
          setAnnouncement(
            (ball.wicket ? t(langRef.current, "announce.wicket", { batter: ball.batter }) : "") +
            t(langRef.current, "announce.score", {
              runs: ball.scoreAfter.runs,
              wickets: ball.scoreAfter.wickets,
              overs
            })
          );
        }
      }
      setBalls((current) => [ball, ...current.filter((item) => item.seq !== ball.seq)].slice(0, 50));
      if (ball.match) {
        setMatch(ball.match);
        mergeMatchEntry(ball.match);
      }
      if (gap) {
        fetch(`/api/matches/${matchId}/balls`)
          .then((res) => res.json())
          .then((data) => { if (alive && data.balls) setBalls([...data.balls].reverse()); })
          .catch(() => {});
      }
    }

    async function load() {
      const [matchRes, ballsRes] = await Promise.all([
        fetch(`/api/matches/${matchId}`),
        fetch(`/api/matches/${matchId}/balls`)
      ]);
      if (!matchRes.ok || !ballsRes.ok) throw new Error("API unavailable");
      const matchData = await matchRes.json();
      const ballsData = await ballsRes.json();
      if (!alive) return;
      setMatch(matchData.match);
      mergeMatchEntry(matchData.match);
      setBalls([...ballsData.balls].reverse());
      const latestBallSeq = ballsData.balls.length
        ? ballsData.balls[ballsData.balls.length - 1].seq
        : matchData.match.currentSeq || 0;
      rememberSeq(Math.max(seenSeq(), latestBallSeq));
      setError("");
    }

    function connect() {
      if (!alive) return;
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      socket = new WebSocket(`${protocol}//${window.location.host}/ws?matchId=${encodeURIComponent(matchId)}&since=${seenSeq()}`);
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
        if (!alive) return;
        if (message.matchId && message.matchId !== matchId) return;
        if (message.type === "ball") applyBall(message);
        if (message.type === "commentary_update") {
          const update = message.ball || message;
          const seq = update.seq;
          if (seq && (update.commentary || update.commentaryHi)) {
            setBalls((current) =>
              current.map((ball) =>
                ball.seq === seq
                  ? {
                      ...ball,
                      commentary: update.commentary || ball.commentary,
                      commentarySource: update.commentarySource || ball.commentarySource || "llm",
                      commentaryHi: update.commentaryHi || ball.commentaryHi || null,
                      commentaryHiSource: update.commentaryHiSource || ball.commentaryHiSource || "template"
                    }
                  : ball
              )
            );
          }
        }
        if (message.type === "leaderboard" && message.leaderboard) {
          setLeaderboard(message.leaderboard);
          fetchLeaderboard(matchId);
        }
        if (message.type === "prediction_scored") {
          fetchMyPrediction(matchId);
          fetchLeaderboard(matchId);
        }
        if (message.type === "captain_bonus") {
          fetchCaptain(matchId);
          fetchMyPrediction(matchId);
          fetchLeaderboard(matchId);
        }
        if (message.type === "innings_summary" && message.summary) {
          setLiveSummary(message.summary);
        }
        if (message.type === "reactions" && message.counts) {
          setLiveReactions(message);
        }
        if (message.type === "chat" && message.message) {
          setLiveMessages((current) => [
            ...current.filter((item) => item.id !== message.message.id),
            message.message
          ].slice(-50));
        }
        if (message.type === "caught_up") {
          liveRef.current = true;
          fetch(`/api/matches/${matchId}`)
            .then((res) => res.json())
            .then((data) => {
              if (alive && data.match) {
                setMatch(data.match);
                mergeMatchEntry(data.match);
              }
            })
            .catch(() => {});
          fetchMyPrediction(matchId);
        }
        if (message.type === "snapshot" && message.match && message.match.id === matchId) {
          liveRef.current = true;
          rememberSeq(message.seq || 0);
          setMatch(message.match);
          mergeMatchEntry(message.match);
          fetch(`/api/matches/${matchId}/balls`)
            .then((res) => res.json())
            .then((data) => { if (alive && data.balls) setBalls([...data.balls].reverse()); })
            .catch(() => {});
          fetchMyPrediction(matchId);
        }
      };
      socket.onclose = () => {
        if (!alive) return;
        liveRef.current = false;
        setConnected(false);
        setError({ key: "error.connectionDropped" });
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
          setError({ key: "error.feedReconnecting" });
          reconnectTimer = setTimeout(start, 3000);
        });
    }
    start();

    return () => {
      alive = false;
      liveRef.current = false;
      clearTimeout(reconnectTimer);
      if (socket) {
        socket.onclose = null;
        socket.onerror = null;
        socket.close();
      }
    };
  }, [selectedMatchId, fetchLeaderboard, fetchMyPrediction, fetchCaptain]);

  function selectMatch(matchId) {
    if (matchId === selectedRef.current) return;
    selectedRef.current = matchId;
    liveRef.current = false;
    setSelectedMatchId(matchId);
    setMatch(null);
    setBalls([]);
    setLeaderboard([]);
    setMe(null);
    setMyPrediction(null);
    setPredictMessage("");
    setCaptainState(null);
    setCaptainMessage("");
    setLiveMessages([]);
    setLiveSummary(null);
    setLiveReactions(null);
    setAnnouncement("");
    setConnected(false);
    setError("");
  }

  function chooseLang(nextLang) {
    setLang(nextLang);
    try {
      localStorage.setItem(LANG_KEY, nextLang);
    } catch {}
  }

  function handleLogin(nextUser, nextToken) {
    setUser(nextUser);
    setToken(nextToken);
    storageSet(TOKEN_KEY, nextToken);
    storageSet(USER_KEY, JSON.stringify(nextUser));
    setLoginOpen(false);
  }

  function handleLogout() {
    setProfileOpen(false);
    setUser(null);
    setToken("");
    setMyPrediction(null);
    setMe(null);
    setCaptainState((current) => (current ? { ...current, captain: null } : current));
    setCaptainMessage("");
    storageRemove(TOKEN_KEY);
    storageRemove(USER_KEY);
  }

  async function handlePredict(bucket) {
    if (!user || !token) {
      setLoginOpen(true);
      return;
    }
    if (!match || predictBusy) return;
    const matchId = selectedMatchId;
    const target = predictionTarget(match);
    setPredictBusy(true);
    setPredictMessage("");
    try {
      const res = await fetch(`/api/matches/${matchId}/predictions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ innings: target.innings, over: target.over, bucket })
      });
      const data = await res.json().catch(() => ({}));
      if (selectedRef.current !== matchId) return;
      if (res.status === 201 && data.prediction) {
        setMyPrediction((current) => ({ ...(current || {}), next: data.prediction }));
        setPredictMessage({ key: "predict.msgLocked", vars: { bucket, over: target.over } });
      } else if (res.status === 409) {
        setPredictMessage({ key: "predict.msgAlready" });
        fetchMyPrediction(matchId);
      } else if (res.status === 423) {
        setPredictMessage(data.error?.message || { key: "predict.msgOverLocked" });
        fetchMyPrediction(matchId);
      } else if (res.status === 401) {
        handleLogout();
        setLoginOpen(true);
      } else {
        setPredictMessage(data.error?.message || { key: "predict.msgSaveFail" });
      }
    } catch {
      if (selectedRef.current === matchId) {
        setPredictMessage({ key: "predict.msgConnFail" });
      }
    } finally {
      setPredictBusy(false);
    }
  }

  async function handlePickCaptain(player) {
    if (!user || !token) {
      setLoginOpen(true);
      return;
    }
    if (!match || captainBusy) return;
    const matchId = selectedMatchId;
    setCaptainBusy(true);
    setCaptainMessage("");
    try {
      const res = await fetch(`/api/matches/${matchId}/captain`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ player })
      });
      const data = await res.json().catch(() => ({}));
      if (selectedRef.current !== matchId) return;
      if ((res.status === 200 || res.status === 201) && data.captain) {
        setCaptainState((current) => ({
          ...(current || { matchId, squads: [] }),
          captain: data.captain,
          locked: false,
          loading: false,
          error: ""
        }));
        setCaptainMessage({ key: "captain.msgSet", vars: { player: data.captain.player } });
        fetchLeaderboard(matchId);
      } else if (res.status === 423) {
        setCaptainState((current) => ({
          ...(current || { matchId, squads: [] }),
          captain: data.captain || current?.captain || null,
          locked: true,
          loading: false,
          error: ""
        }));
        setCaptainMessage(data.error?.message || { key: "captain.msgLocked" });
        fetchCaptain(matchId);
      } else if (res.status === 401) {
        handleLogout();
        setLoginOpen(true);
      } else {
        setCaptainMessage(data.error?.message || { key: "captain.msgSaveFail" });
      }
    } catch {
      if (selectedRef.current === matchId) {
        setCaptainMessage({ key: "captain.msgConnFail" });
      }
    } finally {
      setCaptainBusy(false);
    }
  }

  const selectedEntry = matches.find((entry) => entry.id === selectedMatchId) || null;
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
        <div className="brand">{t(lang, "brand")}</div>
        <div className="topbar-actions">
          <ThemeToggle theme={theme} onToggle={chooseTheme} lang={lang} />
          <div className="lang-toggle" role="group" aria-label={t(lang, "lang.groupAria")}>
            <button
              type="button"
              className={`lang-btn${lang === "en" ? " selected" : ""}`}
              aria-pressed={lang === "en"}
              aria-label={t(lang, "lang.englishAria")}
              onClick={() => chooseLang("en")}
            >
              EN
            </button>
            <button
              type="button"
              className={`lang-btn${lang === "hi" ? " selected" : ""}`}
              aria-pressed={lang === "hi"}
              aria-label={t(lang, "lang.hindiAria")}
              lang="hi"
              onClick={() => chooseLang("hi")}
            >
              हिंदी
            </button>
          </div>
          <div
            className={`live${connected ? "" : " reconnecting"}`}
            role="status"
            aria-label={t(lang, connected ? "live.aria" : "live.reconnectingAria")}
          >
            <span className="dot" />
            <span className="live-text">{t(lang, connected ? "live.badge" : "live.reconnectingBadge")}</span>
          </div>
          <button
            type="button"
            className={`profile-entry-btn${user ? "" : " guest"}`}
            aria-label={user ? t(lang, "profile.openAria", { name: user.name }) : t(lang, "profile.openGuestAria")}
            onClick={() => setProfileOpen(true)}
          >
            <span className="profile-entry-avatar" aria-hidden="true">
              {user ? (
                user.name.trim().charAt(0).toUpperCase()
              ) : (
                <svg
                  viewBox="0 0 24 24"
                  width="20"
                  height="20"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  focusable="false"
                >
                  <circle cx="12" cy="8" r="4" />
                  <path d="M4 21c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5" />
                </svg>
              )}
            </span>
            {user ? (
              <span className="topbar-user profile-entry-name">{user.name}</span>
            ) : (
              <span className="profile-entry-label">{t(lang, "profile.entry")}</span>
            )}
          </button>
          {user ? (
            <button type="button" className="topbar-btn topbar-signout" onClick={handleLogout}>{t(lang, "auth.signOut")}</button>
          ) : (
            <button type="button" className="topbar-btn primary" onClick={() => setLoginOpen(true)}>{t(lang, "auth.signIn")}</button>
          )}
        </div>
      </header>
      <div className="sr-only" aria-live="polite" role="status">{announcement}</div>
      <MatchSwitcher matches={matches} selectedId={selectedMatchId} onSelect={selectMatch} lang={lang} />
      {!match && !error && (
        <section className="skeleton-wrap" aria-busy="true" aria-label={t(lang, "loading.matchAria")}>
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
          <p className="sr-only">{t(lang, "loading.match")}</p>
        </section>
      )}
      {error && <section className="card error" role="alert">{messageText(lang, error)}</section>}
      {match && (
        <>
          <section className="match-head">
            <div>
              <h1>{match.teams[0].name} {t(lang, "match.vs")} {match.teams[1].name}</h1>
              <p>{match.status === "innings_break" ? t(lang, "match.inningsBreak") : inningsLabel(lang, match.innings)} · {selectedEntry?.paused ? t(lang, "match.paused") : match.id === "demo" ? t(lang, "match.demoLive") : t(lang, "match.live")}</p>
            </div>
            <strong>{match.battingTeam} {match.score.runs}/{match.score.wickets} · {t(lang, "match.oversSuffix", { overs: match.score.overs })}</strong>
          </section>
          <section className="scorebug-strip" aria-label={t(lang, "score.aria")}>
            <span className="strip-team">{match.battingTeam}</span>
            <span className="strip-score">{match.score.runs}/{match.score.wickets}</span>
            <span className="strip-overs">{t(lang, "score.ov", { overs: match.score.overs })}</span>
            <span className="strip-meta">{t(lang, "score.crr", { crr: match.score.crr })}</span>
            <span className="strip-meta">
              {match.score.target
                ? t(lang, "score.need", { runs: match.score.runsNeeded, balls: match.score.ballsLeft })
                : t(lang, "score.projected", { runs: match.score.projected ?? "-" })}
            </span>
            <span className="strip-over" aria-label={t(lang, "score.thisOverAria")}>
              {match.thisOver.length === 0 && <span className="strip-chip empty">·</span>}
              {match.thisOver.map((chip, index) => (
                <span key={index} className={`strip-chip ${chip === "W" ? "wicket" : chip === "4" ? "four" : chip === "6" ? "six" : ""}`}>{chip}</span>
              ))}
            </span>
          </section>
          <TabBar activeTab={activeTab} onSelect={selectTab} lang={lang} />
          <div
            className="tab-panel"
            role="tabpanel"
            id="panel-live"
            aria-labelledby="tab-live"
            hidden={activeTab !== "live"}
          >
          <section className="grid">
            <div className="column">
              <div className="card scorebug">
                <div className="team-code">{match.battingTeam}</div>
                <div className="score">{match.score.runs}/{match.score.wickets}</div>
                <div className="overs">{t(lang, "score.ov", { overs: match.score.overs })}</div>
                <div className="score-meta">
                  <span>{t(lang, "score.crr", { crr: match.score.crr })}</span>
                  <span>{match.score.target ? t(lang, "score.need", { runs: match.score.runsNeeded, balls: match.score.ballsLeft }) : t(lang, "score.projected", { runs: match.score.projected ?? "-" })}</span>
                </div>
                <div className="this-over">
                  {match.thisOver.length === 0 && <span className="chip empty">·</span>}
                  {match.thisOver.map((chip, index) => (
                    <span key={index} className={`chip ${chip === "W" ? "wicket" : chip === "4" ? "four" : chip === "6" ? "six" : ""}`}>{chip}</span>
                  ))}
                </div>
                <p className="players player-links">
                  <button
                    type="button"
                    className="player-link"
                    aria-label={t(lang, "player.viewAria", { name: match.striker })}
                    onClick={() => setSelectedPlayer(match.striker)}
                  >
                    {match.striker}*
                  </button>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    className="player-link"
                    aria-label={t(lang, "player.viewAria", { name: match.nonStriker })}
                    onClick={() => setSelectedPlayer(match.nonStriker)}
                  >
                    {match.nonStriker}
                  </button>
                </p>
                <p className="players muted player-links">
                  <span>{t(lang, "score.bowling")}</span>
                  <button
                    type="button"
                    className="player-link"
                    aria-label={t(lang, "player.viewAria", { name: match.bowler })}
                    onClick={() => setSelectedPlayer(match.bowler)}
                  >
                    {match.bowler}
                  </button>
                </p>
                <ShareCardButton
                  key={selectedMatchId}
                  matchId={selectedMatchId}
                  match={match}
                  balls={balls}
                  liveSummary={liveSummary}
                  lang={lang}
                />
              </div>
              <ReactionBar
                key={selectedMatchId}
                matchId={selectedMatchId}
                match={match}
                user={user}
                token={token}
                liveReactions={liveReactions}
                onSignIn={() => setLoginOpen(true)}
                lang={lang}
              />
              <InningsSummaryCard
                key={selectedMatchId}
                matchId={selectedMatchId}
                match={match}
                liveSummary={liveSummary}
                lang={lang}
              />
              {user?.role === "admin" && (
                <AdminControls key={selectedMatchId} matchId={selectedMatchId} token={token} lang={lang} />
              )}
            </div>
            <div className="card feed">
              <h2>{t(lang, "feed.title")}</h2>
              {balls.length === 0 && <p className="muted">{t(lang, "feed.empty")}</p>}
              {balls.slice(0, 12).map((ball) => {
                const hindi = lang === "hi" && ball.commentaryHi;
                const source = hindi ? ball.commentaryHiSource : ball.commentarySource;
                return (
                <article className="ball" key={ball.seq}>
                  <span className="over-label">{ball.over - 1}.{ball.ballInOver}</span>
                  <span className={`chip ${ball.wicket ? "wicket" : ball.batRuns === 4 ? "four" : ball.batRuns === 6 ? "six" : ""}`}>
                    {ball.wicket ? "W" : ball.extraType === "wide" ? "wd" : ball.batRuns}
                  </span>
                  <div className="ball-body">
                    <p lang={hindi ? "hi" : "en"}>{hindi ? ball.commentaryHi : ball.commentary}</p>
                    <span className="commentary-source">
                      {t(lang, source === "llm" ? "feed.aiSource" : "feed.templateSource")}
                    </span>
                  </div>
                </article>
                );
              })}
            </div>
            <div className="column">
              <Leaderboard leaderboard={leaderboard} user={user} me={me} lang={lang} />
              <PointsTable lang={lang} />
              <TopPlayersCard onSelectPlayer={setSelectedPlayer} lang={lang} />
              <section className="card ask-card" aria-label={t(lang, "ask.cardTitle")}>
                <h2>{t(lang, "ask.cardTitle")}</h2>
                <AskPanel
                  key={selectedMatchId}
                  matchId={selectedMatchId}
                  user={user}
                  token={token}
                  onSignIn={() => setLoginOpen(true)}
                  lang={lang}
                />
              </section>
            </div>
          </section>
          </div>
          <div
            className="tab-panel"
            role="tabpanel"
            id="panel-scorecard"
            aria-labelledby="tab-scorecard"
            hidden={activeTab !== "scorecard"}
          >
            <ScorecardView
              key={selectedMatchId}
              matchId={selectedMatchId}
              match={match}
              balls={balls}
              lang={lang}
            />
          </div>
          <div
            className="tab-panel"
            role="tabpanel"
            id="panel-stats"
            aria-labelledby="tab-stats"
            hidden={activeTab !== "stats"}
          >
            <MatchCharts
              key={selectedMatchId}
              matchId={selectedMatchId}
              match={match}
              balls={balls}
              lang={lang}
            />
          </div>
          <div
            className="tab-panel"
            role="tabpanel"
            id="panel-predict"
            aria-labelledby="tab-predict"
            hidden={activeTab !== "predict"}
          >
            <div className="predict-panel-grid">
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
            captainState={captainState}
            onPickCaptain={handlePickCaptain}
            onRetryCaptain={() => fetchCaptain(selectedMatchId)}
            captainBusy={captainBusy}
            captainMessage={captainMessage}
            lang={lang}
          />
              <Leaderboard leaderboard={leaderboard} user={user} me={me} lang={lang} />
            </div>
          </div>
          <div
            className="tab-panel"
            role="tabpanel"
            id="panel-chat"
            aria-labelledby="tab-chat"
            hidden={activeTab !== "chat"}
          >
            <div className="chat-panel-wrap">
          <section className="card chat-card" aria-label={t(lang, "chat.cardTitle")}>
            <h2>{t(lang, "chat.cardTitle")}</h2>
            <ChatPanel
              key={selectedMatchId}
              matchId={selectedMatchId}
              user={user}
              token={token}
              liveMessages={liveMessages}
              onSignIn={() => setLoginOpen(true)}
              lang={lang}
            />
          </section>
            </div>
          </div>
        </>
      )}
      <LoginSheet
        open={loginOpen}
        onClose={() => setLoginOpen(false)}
        onLogin={handleLogin}
        lang={lang}
      />
      {profileOpen && (
        <ProfileView
          user={user}
          token={token}
          onClose={() => setProfileOpen(false)}
          onSignIn={() => {
            setProfileOpen(false);
            setLoginOpen(true);
          }}
          onSignOut={handleLogout}
          lang={lang}
        />
      )}
      {selectedPlayer && (
        <PlayerProfileSheet
          key={selectedPlayer}
          playerName={selectedPlayer}
          onClose={() => setSelectedPlayer(null)}
          lang={lang}
        />
      )}
    </main>
  );
}
