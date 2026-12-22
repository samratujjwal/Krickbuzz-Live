import { useEffect, useRef, useState } from "react";
import {
  buildShareCardModel,
  canvasToPngBlob,
  createShareCardCanvas,
  ensureShareCardFonts
} from "../share-card.js";

function ShareIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <path
        d="M12 15V4m0 0L8 7.5M12 4l4 3.5M5 12v7a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 19v-7"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function ShareCardButton({ matchId, match, balls = [], liveSummary = null }) {
  const [summary, setSummary] = useState(null);
  const [table, setTable] = useState([]);
  const [state, setState] = useState("idle");
  const [message, setMessage] = useState("");
  const busyRef = useRef(false);
  const status = match ? match.status : "";
  const matchNumber = match ? match.matchNumber : null;
  const innings = match ? match.innings : null;

  useEffect(() => {
    if (!matchId) return undefined;
    let alive = true;
    async function loadSummary() {
      try {
        const res = await fetch(`/api/matches/${matchId}/summary`);
        if (!res.ok) return;
        const data = await res.json();
        if (!alive) return;
        const summaries = Array.isArray(data.summaries) ? data.summaries : [];
        setSummary(data.summary || (summaries.length ? summaries[summaries.length - 1] : null));
      } catch {}
    }
    loadSummary();
    const timer = setInterval(loadSummary, 20000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [matchId, status, matchNumber, innings]);

  useEffect(() => {
    let alive = true;
    async function loadTable() {
      try {
        const res = await fetch("/api/tournament/table");
        if (!res.ok) return;
        const data = await res.json();
        if (alive) setTable(Array.isArray(data.table) ? data.table : []);
      } catch {}
    }
    loadTable();
    const timer = setInterval(loadTable, 20000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  const effectiveSummary =
    liveSummary && liveSummary.matchId === matchId &&
    (!summary || liveSummary.matchNumber > summary.matchNumber ||
      (liveSummary.matchNumber === summary.matchNumber && liveSummary.innings >= summary.innings))
      ? liveSummary
      : summary;

  async function handleShare() {
    if (busyRef.current || !match) return;
    const model = buildShareCardModel({ match, balls, summary: effectiveSummary, table });
    if (!model) {
      setState("error");
      setMessage("Scorecard is not ready yet. Try again in a moment.");
      return;
    }
    busyRef.current = true;
    setState("generating");
    setMessage("Creating your scorecard image...");
    try {
      await ensureShareCardFonts();
      const canvas = createShareCardCanvas(model);
      const blob = await canvasToPngBlob(canvas);
      const file = new File([blob], model.fileName, { type: "image/png" });
      const shareData = { files: [file], title: "Krikbuzz Live scorecard", text: model.shareText };
      if (typeof navigator !== "undefined" &&
          typeof navigator.share === "function" &&
          typeof navigator.canShare === "function" &&
          navigator.canShare(shareData)) {
        await navigator.share(shareData);
        setState("shared");
        setMessage("Scorecard shared.");
      } else {
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = model.fileName;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
        setState("downloaded");
        setMessage("Scorecard downloaded as a PNG image.");
      }
    } catch (error) {
      if (error && error.name === "AbortError") {
        setState("idle");
        setMessage("Share cancelled. The scorecard was not sent.");
      } else {
        setState("error");
        setMessage("The scorecard could not be created. Try again.");
      }
    } finally {
      busyRef.current = false;
    }
  }

  const busy = state === "generating";
  return (
    <div className="share-card">
      <button
        type="button"
        className="share-card-btn"
        onClick={handleShare}
        disabled={busy || !match}
        aria-label="Share scorecard image"
      >
        <ShareIcon />
        <span>{busy ? "Creating scorecard..." : "Share scorecard"}</span>
      </button>
      <p
        className={`share-card-status${state === "error" ? " share-card-error" : ""}`}
        role={state === "error" ? "alert" : "status"}
        aria-live="polite"
      >
        {message}
      </p>
    </div>
  );
}
