import { useEffect, useRef, useState } from "react";
import { messageText, t } from "../i18n.js";

const SUGGESTION_KEYS = [
  "ask.suggestTopScorer",
  "ask.suggestSixes",
  "ask.suggestRunRate",
  "ask.suggestNeeded"
];

const styles = {
  panel: { display: "flex", flexDirection: "column", gap: 12 },
  chips: { display: "flex", flexWrap: "wrap", gap: 8 },
  chip: {
    minHeight: 48,
    maxWidth: "100%",
    overflowWrap: "anywhere",
    padding: "8px 14px",
    border: "1px solid var(--line)",
    borderRadius: 999,
    background: "var(--card)",
    color: "var(--pitch-text)",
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
    color: "var(--on-ink)",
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
    background: "var(--bubble)",
    borderRadius: 10,
    padding: "14px 16px",
    display: "flex",
    flexDirection: "column",
    gap: 8
  },
  question: { fontSize: 14, fontWeight: 600, color: "var(--muted)" },
  answerText: { fontSize: 17, lineHeight: 1.45 },
  evidence: { fontSize: 14, fontWeight: 600, color: "var(--pitch-text)" },
  error: {
    background: "var(--danger-bg)",
    border: "1px solid var(--danger-line)",
    color: "var(--danger-text)",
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
    padding: "12px 4px",
    minHeight: 48
  },
  mic: {
    flex: "0 0 auto",
    width: 48,
    minWidth: 48,
    minHeight: 48,
    border: "1px solid var(--line)",
    borderRadius: 8,
    background: "var(--card)",
    color: "var(--pitch-text)",
    cursor: "pointer",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    padding: 0
  },
  micListening: {
    background: "var(--live)",
    borderColor: "var(--live)",
    color: "var(--on-ink)"
  },
  listening: {
    display: "flex",
    alignItems: "center",
    gap: 10,
    background: "var(--soft)",
    borderRadius: 10,
    padding: "10px 14px",
    fontSize: 15,
    fontWeight: 600,
    color: "var(--pitch-text)"
  }
};

export function getSpeechRecognitionCtor() {
  if (typeof window === "undefined") return null;
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

export function voiceErrorMessage(code, lang = "en") {
  if (code === "not-allowed" || code === "service-not-allowed") {
    return t(lang, "ask.voiceDenied");
  }
  if (code === "no-speech") {
    return t(lang, "ask.voiceNoSpeech");
  }
  if (code === "audio-capture") {
    return t(lang, "ask.voiceNoMic");
  }
  if (code === "network") {
    return t(lang, "ask.voiceNetwork");
  }
  if (code === "aborted") return "";
  return t(lang, "ask.voiceStopped");
}

function MicIcon() {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3z" />
      <path d="M5 11a7 7 0 0 0 14 0" />
      <path d="M12 18v3" />
    </svg>
  );
}

function evidenceLine(result, lang = "en") {
  const basedOn = result?.basedOn || {};
  const parts = [t(lang, "ask.fromData")];
  if (basedOn.overs !== undefined && basedOn.overs !== null && basedOn.overs !== "") {
    parts.push(t(lang, "ask.oversPart", { overs: basedOn.overs }));
  }
  if (basedOn.score) parts.push(String(basedOn.score));
  return parts.join(" · ");
}

export default function AskPanel({ matchId, user, token, onSignIn, lang = "en" }) {
  const [question, setQuestion] = useState("");
  const [result, setResult] = useState(null);
  const [askedQuestion, setAskedQuestion] = useState("");
  const [error, setError] = useState("");
  const [asking, setAsking] = useState(false);
  const [voiceSupported] = useState(() => Boolean(getSpeechRecognitionCtor()));
  const [listening, setListening] = useState(false);
  const [voiceError, setVoiceError] = useState("");
  const recognitionRef = useRef(null);

  function cancelRecognition() {
    const recognition = recognitionRef.current;
    recognitionRef.current = null;
    setListening(false);
    if (recognition) {
      try {
        recognition.abort();
      } catch {}
    }
  }

  useEffect(() => {
    return () => {
      const recognition = recognitionRef.current;
      recognitionRef.current = null;
      if (recognition) {
        try {
          recognition.abort();
        } catch {}
      }
    };
  }, []);

  async function ask(text) {
    const trimmed = text.trim();
    if (!trimmed || asking) return;
    cancelRecognition();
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
        setError({ key: "ask.sessionExpired" });
        if (onSignIn) onSignIn();
      } else {
        setError(data.error?.message || { key: "ask.fail" });
      }
    } catch {
      setError({ key: "ask.connFail" });
    } finally {
      setAsking(false);
    }
  }

  function submit(event) {
    event.preventDefault();
    cancelRecognition();
    ask(question);
  }

  function toggleVoice() {
    if (listening) {
      cancelRecognition();
      return;
    }
    const SpeechRecognitionCtor = getSpeechRecognitionCtor();
    if (!SpeechRecognitionCtor || asking) return;
    setVoiceError("");
    setError("");
    let recognition;
    try {
      recognition = new SpeechRecognitionCtor();
    } catch {
      setVoiceError(voiceErrorMessage("", lang));
      return;
    }
    recognition.lang = lang === "hi" ? "hi-IN" : "en-IN";
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.maxAlternatives = 1;
    recognition.onresult = (event) => {
      if (recognitionRef.current !== recognition) return;
      let finalText = "";
      let interimText = "";
      const results = event.results || [];
      for (let index = event.resultIndex || 0; index < results.length; index += 1) {
        const result = results[index];
        const transcript = result && result[0] ? String(result[0].transcript || "") : "";
        if (result && result.isFinal) finalText += transcript;
        else interimText += transcript;
      }
      const spoken = finalText.trim();
      if (spoken) {
        setQuestion(spoken.slice(0, 280));
        ask(spoken.slice(0, 280));
      } else if (interimText.trim()) {
        setQuestion(interimText.trim().slice(0, 280));
      }
    };
    recognition.onerror = (event) => {
      if (recognitionRef.current !== recognition) return;
      recognitionRef.current = null;
      setListening(false);
      const message = voiceErrorMessage(event ? event.error : "", lang);
      if (message) setVoiceError(message);
    };
    recognition.onend = () => {
      if (recognitionRef.current !== recognition) return;
      recognitionRef.current = null;
      setListening(false);
    };
    recognitionRef.current = recognition;
    try {
      recognition.start();
      setListening(true);
    } catch {
      recognitionRef.current = null;
      setListening(false);
      setVoiceError(voiceErrorMessage("", lang));
    }
  }

  return (
    <section style={styles.panel} aria-label={t(lang, "ask.cardTitle")}>
      <div style={styles.chips}>
        {SUGGESTION_KEYS.map((suggestionKey) => (
          <button
            key={suggestionKey}
            type="button"
            style={{ ...styles.chip, opacity: asking ? 0.55 : 1 }}
            disabled={asking}
            onClick={() => ask(t("en", suggestionKey))}
          >
            {t(lang, suggestionKey)}
          </button>
        ))}
      </div>
      {result && (
        <div style={result.grounded ? styles.answer : styles.refusal} aria-live="polite">
          <div style={styles.question}>{askedQuestion}</div>
          <div style={styles.answerText}>{result.answer}</div>
          {result.grounded ? (
            <div style={styles.evidence}>{evidenceLine(result, lang)}</div>
          ) : (
            <div style={styles.question}>{t(lang, "ask.notInData")}</div>
          )}
        </div>
      )}
      {error && (
        <div style={styles.error} role="alert">
          {messageText(lang, error)}
        </div>
      )}
      {voiceError && (
        <div style={styles.error} role="alert">
          {voiceError}
        </div>
      )}
      {listening && (
        <div style={styles.listening} role="status" aria-live="polite">
          <span className="voice-listening-dot" aria-hidden="true" />
          <span>{t(lang, "ask.listening")}</span>
        </div>
      )}
      {user && token ? (
        <form style={styles.form} onSubmit={submit}>
          <label htmlFor="ask-input" className="sr-only">
            {t(lang, "ask.inputLabel")}
          </label>
          <input
            id="ask-input"
            style={styles.input}
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            maxLength={280}
            placeholder={t(lang, "ask.placeholder")}
            autoComplete="off"
          />
          {voiceSupported && (
            <button
              type="button"
              style={{
                ...styles.mic,
                ...(listening ? styles.micListening : {}),
                opacity: asking ? 0.55 : 1
              }}
              disabled={asking}
              aria-pressed={listening}
              aria-label={t(lang, listening ? "ask.micStop" : "ask.micStart")}
              title={t(lang, listening ? "ask.micStop" : "ask.micStart")}
              onClick={toggleVoice}
            >
              <MicIcon />
            </button>
          )}
          <button
            type="submit"
            style={{ ...styles.ask, opacity: asking || !question.trim() ? 0.55 : 1 }}
            disabled={asking || !question.trim()}
            aria-busy={asking}
          >
            {t(lang, asking ? "ask.asking" : "ask.button")}
          </button>
        </form>
      ) : (
        <div style={styles.guest}>
          <span>{t(lang, "ask.guest")}</span>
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
