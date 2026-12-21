import { useState } from "react";

const SUGGESTIONS = [
  "Who is the top scorer?",
  "How many sixes so far?",
  "What is the run rate?",
  "How many runs are needed?"
];

const styles = {
  panel: { display: "flex", flexDirection: "column", gap: 12 },
  chips: { display: "flex", flexWrap: "wrap", gap: 8 },
  chip: {
    minHeight: 48,
    padding: "8px 14px",
    border: "1px solid var(--line)",
    borderRadius: 999,
    background: "var(--card)",
    color: "var(--pitch-dark)",
    font: "inherit",
    fontSize: 15,
    fontWeight: 600,
    cursor: "pointer"
  },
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
  ask: {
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
  answer: {
    background: "var(--soft)",
    borderRadius: 10,
    padding: "14px 16px",
    display: "flex",
    flexDirection: "column",
    gap: 8
  },
  refusal: {
    background: "#eef1ee",
    borderRadius: 10,
    padding: "14px 16px",
    display: "flex",
    flexDirection: "column",
    gap: 8
  },
  question: { fontSize: 14, fontWeight: 600, color: "var(--muted)" },
  answerText: { fontSize: 17, lineHeight: 1.45 },
  evidence: { fontSize: 14, fontWeight: 600, color: "var(--pitch-dark)" },
  error: {
    background: "#fdf0ef",
    border: "1px solid #f5c8c4",
    color: "#962820",
    borderRadius: 10,
    padding: "10px 14px",
    fontSize: 15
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
    padding: "12px 4px",
    minHeight: 48
  }
};

function evidenceLine(result) {
  const basedOn = result?.basedOn || {};
  const parts = ["From match data"];
  if (basedOn.overs !== undefined && basedOn.overs !== null && basedOn.overs !== "") {
    parts.push(`${basedOn.overs} overs`);
  }
  if (basedOn.score) parts.push(String(basedOn.score));
  return parts.join(" · ");
}

export default function AskPanel({ matchId = "demo", user, token, onSignIn }) {
  const [question, setQuestion] = useState("");
  const [result, setResult] = useState(null);
  const [askedQuestion, setAskedQuestion] = useState("");
  const [error, setError] = useState("");
  const [asking, setAsking] = useState(false);

  async function ask(text) {
    const trimmed = text.trim();
    if (!trimmed || asking) return;
    if (!user || !token) {
      if (onSignIn) onSignIn();
      return;
    }
    setAsking(true);
    setError("");
    try {
      const res = await fetch(`/api/matches/${matchId}/ask`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ question: trimmed })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && typeof data.answer === "string") {
        setResult(data);
        setAskedQuestion(trimmed);
        setQuestion("");
      } else if (res.status === 401) {
        setError("Your session has expired. Sign in again to ask the match.");
        if (onSignIn) onSignIn();
      } else {
        setError(data.error?.message || "The match could not answer that. Try again.");
      }
    } catch {
      setError("The match could not answer that. Check your connection and try again.");
    } finally {
      setAsking(false);
    }
  }

  function submit(event) {
    event.preventDefault();
    ask(question);
  }

  return (
    <section style={styles.panel} aria-label="Ask the match">
      <div style={styles.chips}>
        {SUGGESTIONS.map((suggestion) => (
          <button
            key={suggestion}
            type="button"
            style={{ ...styles.chip, opacity: asking ? 0.55 : 1 }}
            disabled={asking}
            onClick={() => ask(suggestion)}
          >
            {suggestion}
          </button>
        ))}
      </div>
      {result && (
        <div style={result.grounded ? styles.answer : styles.refusal} aria-live="polite">
          <div style={styles.question}>{askedQuestion}</div>
          <div style={styles.answerText}>{result.answer}</div>
          {result.grounded ? (
            <div style={styles.evidence}>{evidenceLine(result)}</div>
          ) : (
            <div style={styles.question}>Not in the match data, so no number is invented.</div>
          )}
        </div>
      )}
      {error && (
        <div style={styles.error} role="alert">
          {error}
        </div>
      )}
      {user && token ? (
        <form style={styles.form} onSubmit={submit}>
          <label htmlFor="ask-input" className="sr-only">
            Ask the match a question
          </label>
          <input
            id="ask-input"
            style={styles.input}
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            maxLength={280}
            placeholder="Ask about this match..."
            autoComplete="off"
          />
          <button
            type="submit"
            style={{ ...styles.ask, opacity: asking || !question.trim() ? 0.55 : 1 }}
            disabled={asking || !question.trim()}
            aria-busy={asking}
          >
            {asking ? "Asking..." : "Ask"}
          </button>
        </form>
      ) : (
        <div style={styles.guest}>
          <span>Sign in to ask the match</span>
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
