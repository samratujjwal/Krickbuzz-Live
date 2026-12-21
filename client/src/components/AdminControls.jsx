import { useState } from "react";

const styles = {
  card: {
    background: "var(--ink)",
    color: "#fff",
    borderRadius: 10,
    padding: "18px 20px",
    display: "flex",
    flexDirection: "column",
    gap: 12
  },
  head: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "baseline",
    gap: 12
  },
  title: { margin: 0, fontSize: 20, lineHeight: 1.15 },
  state: { fontSize: 14, fontWeight: 700, letterSpacing: ".06em", color: "#b2cdbc" },
  row: { display: "flex", gap: 10, flexWrap: "wrap" },
  primary: {
    flex: 1,
    minHeight: 48,
    padding: "0 16px",
    border: 0,
    borderRadius: 8,
    background: "var(--pitch)",
    color: "#fff",
    font: "inherit",
    fontSize: 16,
    fontWeight: 700,
    cursor: "pointer"
  },
  secondary: {
    flex: 1,
    minHeight: 48,
    padding: "0 16px",
    border: "1px solid #355144",
    borderRadius: 8,
    background: "transparent",
    color: "#fff",
    font: "inherit",
    fontSize: 16,
    fontWeight: 700,
    cursor: "pointer"
  },
  message: { margin: 0, fontSize: 15, color: "#d7e6db" },
  error: { margin: 0, fontSize: 15, color: "#f5c8c4" }
};

export default function AdminControls({ matchId = "demo", token }) {
  const [paused, setPaused] = useState(false);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function act(action) {
    if (busy) return;
    setBusy(action);
    setError("");
    try {
      const res = await fetch(`/api/matches/${matchId}/simulate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ action })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error?.message || "Admin action failed. Try again.");
        return;
      }
      if (typeof data.paused === "boolean") setPaused(data.paused);
      if (action === "ball") {
        setMessage(data.ball ? `Ball bowled. Sequence ${data.ball.seq}.` : "Ball bowled.");
      } else if (action === "pause") {
        setMessage("Simulator paused. The demo match is holding.");
      } else {
        setMessage("Simulator resumed. Balls every 3 seconds.");
      }
    } catch {
      setError("Admin action failed. Check your connection and try again.");
    } finally {
      setBusy("");
    }
  }

  return (
    <section style={styles.card} aria-label="Admin controls">
      <div style={styles.head}>
        <h2 style={styles.title}>Admin controls</h2>
        <span style={styles.state}>{paused ? "PAUSED" : "RUNNING"}</span>
      </div>
      <div style={styles.row}>
        <button
          type="button"
          style={{ ...styles.primary, opacity: busy ? 0.55 : 1 }}
          disabled={Boolean(busy)}
          onClick={() => act("ball")}
        >
          {busy === "ball" ? "Bowling..." : "Bowl one ball"}
        </button>
        <button
          type="button"
          style={{ ...styles.secondary, opacity: busy ? 0.55 : 1 }}
          disabled={Boolean(busy)}
          onClick={() => act(paused ? "resume" : "pause")}
          aria-pressed={paused}
        >
          {busy === "pause" || busy === "resume" ? "Working..." : paused ? "Resume" : "Pause"}
        </button>
      </div>
      {message && !error && <p style={styles.message} aria-live="polite">{message}</p>}
      {error && <p style={styles.error} role="alert">{error}</p>}
    </section>
  );
}
