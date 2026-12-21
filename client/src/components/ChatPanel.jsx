import { useEffect, useMemo, useRef, useState } from "react";

const styles = {
  panel: { display: "flex", flexDirection: "column", gap: 12 },
  list: { display: "flex", flexDirection: "column", gap: 8, maxHeight: 420, overflowY: "auto", paddingRight: 4 },
  bubble: { background: "#eef1ee", borderRadius: 10, padding: "8px 12px", maxWidth: "88%", alignSelf: "flex-start" },
  ownBubble: { background: "var(--soft)", alignSelf: "flex-end" },
  name: { fontSize: 13, fontWeight: 600, color: "var(--muted)", marginBottom: 2 },
  text: { fontSize: 16, lineHeight: 1.35, overflowWrap: "anywhere" },
  blocked: { background: "#fdf0ef", border: "1px solid #f5c8c4", color: "#962820", borderRadius: 10, padding: "8px 12px", fontSize: 15 },
  form: { display: "flex", gap: 8 },
  input: {
    flex: 1,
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
    color: "#fff",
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
    gap: 12
  },
  signIn: {
    border: 0,
    background: "none",
    color: "var(--pitch-dark)",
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

export default function ChatPanel({ matchId = "demo", user, token, liveMessages = [], onSignIn }) {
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
        if (alive) setLoadError("Chat history could not load. Live messages will still appear.");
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
        setNotice(data.error?.message || "That message was blocked by moderation.");
      } else if (res.status === 429) {
        const retryAfter = Number(res.headers.get("Retry-After")) || 10;
        setCooldown(retryAfter);
        setNotice(data.error?.message || "Too many messages. Slow down a little.");
      } else {
        setNotice(data.error?.message || "Message could not be sent. Try again.");
      }
    } catch {
      setNotice("Message could not be sent. Check your connection and try again.");
    } finally {
      setSending(false);
    }
  }

  return (
    <section style={styles.panel} aria-label="Fan chat">
      <div style={styles.list} ref={listRef} aria-live="polite">
        {messages.length === 0 && !loadError && (
          <p style={styles.meta}>No messages yet. Start the conversation.</p>
        )}
        {loadError && <p style={styles.meta}>{loadError}</p>}
        {messages.map((message) => {
          const own = user && String(message.userId) === String(user.id);
          return (
            <article
              key={message.id}
              style={{ ...styles.bubble, ...(own ? styles.ownBubble : {}) }}
            >
              <div style={styles.name}>{own ? "You" : message.name}</div>
              <div style={styles.text}>{message.text}</div>
            </article>
          );
        })}
        {notice && (
          <div style={styles.blocked} role="alert">
            {notice}
          </div>
        )}
      </div>
      {user && token ? (
        <form style={styles.form} onSubmit={send}>
          <label htmlFor="chat-input" style={{ position: "absolute", left: -9999 }}>
            Chat message
          </label>
          <input
            id="chat-input"
            style={styles.input}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            maxLength={280}
            placeholder={cooldown > 0 ? `Wait ${cooldown}s to send again` : "Say something..."}
            disabled={cooldown > 0}
            autoComplete="off"
          />
          <button
            type="submit"
            style={{ ...styles.send, opacity: sending || cooldown > 0 || !draft.trim() ? 0.55 : 1 }}
            disabled={sending || cooldown > 0 || !draft.trim()}
          >
            {cooldown > 0 ? `${cooldown}s` : "Send"}
          </button>
        </form>
      ) : (
        <div style={styles.guest}>
          <span>Sign in to join the chat</span>
          {onSignIn && (
            <button type="button" style={styles.signIn} onClick={onSignIn}>
              Sign in
            </button>
          )}
        </div>
      )}
    </section>
  );
}
