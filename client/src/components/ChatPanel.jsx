import { useEffect, useMemo, useRef, useState } from "react";
import { messageText, t } from "../i18n.js";

const styles = {
  panel: { display: "flex", flexDirection: "column", gap: 12 },
  list: { display: "flex", flexDirection: "column", gap: 8, maxHeight: 420, overflowY: "auto", paddingRight: 4 },
  bubble: { background: "var(--bubble)", borderRadius: 10, padding: "8px 12px", maxWidth: "88%", alignSelf: "flex-start" },
  ownBubble: { background: "var(--soft)", alignSelf: "flex-end" },
  name: { fontSize: 13, fontWeight: 600, color: "var(--muted)", marginBottom: 2 },
  text: { fontSize: 16, lineHeight: 1.35, overflowWrap: "anywhere" },
  blocked: { background: "var(--danger-bg)", border: "1px solid var(--danger-line)", color: "var(--danger-text)", borderRadius: 10, padding: "8px 12px", fontSize: 15 },
  form: { display: "flex", gap: 8 },
  input: {
    flex: 1,
    minWidth: 0,
    minHeight: 48,
    border: "1px solid var(--line)",
    borderRadius: 8,
    padding: "0 14px",
    font: "inherit",
    fontSize: 16,
    background: "var(--card)",
    color: "var(--text)"
  },
  send: {
    minHeight: 48,
    padding: "0 20px",
    border: 0,
    borderRadius: 8,
    background: "var(--pitch)",
    color: "var(--on-ink)",
    font: "inherit",
    fontSize: 16,
    fontWeight: 700,
    cursor: "pointer"
  },
  guest: {
    border: "1px dashed var(--line)",
    borderRadius: 8,
    padding: "12px 14px",
    color: "var(--muted)",
    fontSize: 16,
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 12
  },
  signIn: {
    border: 0,
    background: "none",
    color: "var(--pitch-text)",
    font: "inherit",
    fontWeight: 700,
    cursor: "pointer",
    padding: 4
  },
  meta: { color: "var(--muted)", fontSize: 14 }
};

function unwrap(entry) {
  if (!entry) return null;
  return entry.type === "chat" && entry.message ? entry.message : entry;
}

export default function ChatPanel({ matchId, user, token, liveMessages = [], onSignIn, lang = "en" }) {
  const [history, setHistory] = useState([]);
  const [draft, setDraft] = useState("");
  const [notice, setNotice] = useState("");
  const [cooldown, setCooldown] = useState(0);
  const [sending, setSending] = useState(false);
  const [loadError, setLoadError] = useState("");
  const listRef = useRef(null);

  useEffect(() => {
    let alive = true;
    fetch(`/api/matches/${matchId}/chat?limit=50`)
      .then((res) => {
        if (!res.ok) throw new Error("chat history failed");
        return res.json();
      })
      .then((data) => {
        if (alive) setHistory(data.messages || []);
      })
      .catch(() => {
        if (alive) setLoadError({ key: "chat.loadError" });
      });
    return () => {
      alive = false;
    };
  }, [matchId]);

  useEffect(() => {
    if (cooldown <= 0) return undefined;
    const timer = setInterval(() => setCooldown((value) => Math.max(0, value - 1)), 1000);
    return () => clearInterval(timer);
  }, [cooldown > 0]);

  const messages = useMemo(() => {
    const byId = new Map();
    for (const entry of [...history, ...liveMessages]) {
      const message = unwrap(entry);
      if (message && message.id) byId.set(message.id, message);
    }
    return [...byId.values()].sort(
      (a, b) => new Date(a.createdAt) - new Date(b.createdAt)
    );
  }, [history, liveMessages]);

  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages.length, notice]);

  async function send(event) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || sending || cooldown > 0) return;
    setSending(true);
    setNotice("");
    try {
      const res = await fetch(`/api/matches/${matchId}/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ text })
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 201 && data.message) {
        setHistory((current) => [...current, data.message]);
        setDraft("");
      } else if (res.status === 422) {
        setNotice(data.error?.message || { key: "chat.blocked" });
      } else if (res.status === 429) {
        const retryAfter = Number(res.headers.get("Retry-After")) || 10;
        setCooldown(retryAfter);
        setNotice(data.error?.message || { key: "chat.tooMany" });
      } else {
        setNotice(data.error?.message || { key: "chat.sendFail" });
      }
    } catch {
      setNotice({ key: "chat.connFail" });
    } finally {
      setSending(false);
    }
  }

  return (
    <section style={styles.panel} aria-label={t(lang, "chat.cardTitle")}>
      <div style={styles.list} ref={listRef} aria-live="polite">
        {messages.length === 0 && !loadError && (
          <p style={styles.meta}>{t(lang, "chat.empty")}</p>
        )}
        {loadError && <p style={styles.meta}>{messageText(lang, loadError)}</p>}
        {messages.map((message) => {
          const own = user && String(message.userId) === String(user.id);
          return (
            <article
              key={message.id}
              style={{ ...styles.bubble, ...(own ? styles.ownBubble : {}) }}
            >
              <div style={styles.name}>{own ? t(lang, "chat.you") : message.name}</div>
              <div style={styles.text}>{message.text}</div>
            </article>
          );
        })}
        {notice && (
          <div style={styles.blocked} role="alert">
            {messageText(lang, notice)}
          </div>
        )}
      </div>
      {user && token ? (
        <form style={styles.form} onSubmit={send}>
          <label htmlFor="chat-input" style={{ position: "absolute", left: -9999 }}>
            {t(lang, "chat.inputLabel")}
          </label>
          <input
            id="chat-input"
            style={styles.input}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            maxLength={280}
            placeholder={cooldown > 0 ? t(lang, "chat.cooldownPlaceholder", { seconds: cooldown }) : t(lang, "chat.placeholder")}
            disabled={cooldown > 0}
            autoComplete="off"
          />
          <button
            type="submit"
            style={{ ...styles.send, opacity: sending || cooldown > 0 || !draft.trim() ? 0.55 : 1 }}
            disabled={sending || cooldown > 0 || !draft.trim()}
          >
            {cooldown > 0 ? t(lang, "chat.cooldownBtn", { seconds: cooldown }) : t(lang, "chat.send")}
          </button>
        </form>
      ) : (
        <div style={styles.guest}>
          <span>{t(lang, "chat.guest")}</span>
          {onSignIn && (
            <button type="button" style={styles.signIn} onClick={onSignIn}>
              {t(lang, "auth.signIn")}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
