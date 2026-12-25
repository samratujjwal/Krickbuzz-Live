import { useState } from "react";
import { messageText, t } from "../i18n.js";

const styles = {
  card: {
    background: "var(--ink)",
    color: "var(--on-ink)",
    border: "1px solid var(--ink-line)",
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
  state: { fontSize: 14, fontWeight: 700, letterSpacing: ".06em", color: "var(--on-ink-muted)" },
  row: { display: "flex", gap: 10, flexWrap: "wrap" },
  primary: {
    flex: 1,
    minWidth: 0,
    overflowWrap: "anywhere",
    minHeight: 48,
    padding: "0 16px",
    border: 0,
    borderRadius: 8,
    background: "var(--pitch)",
    color: "var(--on-ink)",
    font: "inherit",
    fontSize: 16,
    fontWeight: 700,
    cursor: "pointer"
  },
  secondary: {
    flex: 1,
    minWidth: 0,
    overflowWrap: "anywhere",
    minHeight: 48,
    padding: "0 16px",
    border: "1px solid var(--ink-line)",
    borderRadius: 8,
    background: "transparent",
    color: "var(--on-ink)",
    font: "inherit",
    fontSize: 16,
    fontWeight: 700,
    cursor: "pointer"
  },
  message: { margin: 0, fontSize: 15, color: "var(--on-ink-soft)" },
  error: { margin: 0, fontSize: 15, color: "var(--on-ink-danger)" }
};

export default function AdminControls({ matchId, token, lang = "en" }) {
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
        setError(data.error?.message || { key: "admin.fail" });
        return;
      }
      if (typeof data.paused === "boolean") setPaused(data.paused);
      if (action === "ball") {
        setMessage(data.ball ? { key: "admin.ballSeq", vars: { seq: data.ball.seq } } : { key: "admin.ballDone" });
      } else if (action === "pause") {
        setMessage({ key: "admin.pausedMsg" });
      } else {
        setMessage({ key: "admin.resumedMsg" });
      }
    } catch {
      setError({ key: "admin.connFail" });
    } finally {
      setBusy("");
    }
  }

  return (
    <section style={styles.card} aria-label={t(lang, "admin.title")}>
      <div style={styles.head}>
        <h2 style={styles.title}>{t(lang, "admin.title")}</h2>
        <span style={styles.state}>{t(lang, paused ? "admin.paused" : "admin.running")}</span>
      </div>
      <div style={styles.row}>
        <button
          type="button"
          style={{ ...styles.primary, opacity: busy ? 0.55 : 1 }}
          disabled={Boolean(busy)}
          onClick={() => act("ball")}
        >
          {t(lang, busy === "ball" ? "admin.bowling" : "admin.bowl")}
        </button>
        <button
          type="button"
          style={{ ...styles.secondary, opacity: busy ? 0.55 : 1 }}
          disabled={Boolean(busy)}
          onClick={() => act(paused ? "resume" : "pause")}
          aria-pressed={paused}
        >
          {t(lang, busy === "pause" || busy === "resume" ? "admin.working" : paused ? "admin.resume" : "admin.pause")}
        </button>
      </div>
      {message && !error && <p style={styles.message} aria-live="polite">{messageText(lang, message)}</p>}
      {error && <p style={styles.error} role="alert">{messageText(lang, error)}</p>}
    </section>
  );
}
