import { useEffect, useRef, useState } from "react";

const styles = {
  overlay: {
    position: "fixed",
    inset: 0,
    background: "rgba(14, 36, 26, 0.55)",
    display: "flex",
    alignItems: "flex-end",
    justifyContent: "center",
    zIndex: 50
  },
  sheet: {
    background: "var(--card)",
    color: "var(--text)",
    width: "100%",
    maxWidth: 440,
    borderRadius: "14px 14px 0 0",
    padding: "24px 24px 32px"
  },
  title: { margin: "0 0 4px", fontSize: 26, lineHeight: 1.15 },
  subtitle: { margin: "0 0 20px", color: "var(--muted)", fontSize: 16 },
  field: { display: "flex", flexDirection: "column", gap: 6, marginBottom: 14 },
  label: { fontSize: 15, fontWeight: 600 },
  input: {
    minHeight: 48,
    border: "1px solid var(--line)",
    borderRadius: 8,
    padding: "0 14px",
    font: "inherit",
    fontSize: 16,
    background: "var(--card)",
    color: "var(--text)",
    outlineColor: "var(--pitch)"
  },
  error: {
    background: "#fdf0ef",
    border: "1px solid #f5c8c4",
    color: "#962820",
    borderRadius: 8,
    padding: "10px 14px",
    fontSize: 15,
    marginBottom: 14
  },
  submit: {
    width: "100%",
    minHeight: 52,
    border: 0,
    borderRadius: 8,
    background: "var(--pitch)",
    color: "#fff",
    font: "inherit",
    fontSize: 17,
    fontWeight: 700,
    cursor: "pointer"
  },
  toggle: {
    width: "100%",
    marginTop: 12,
    border: 0,
    background: "none",
    color: "var(--pitch-dark)",
    font: "inherit",
    fontSize: 16,
    fontWeight: 600,
    cursor: "pointer",
    padding: 8
  },
  close: {
    float: "right",
    border: 0,
    background: "none",
    color: "var(--muted)",
    font: "inherit",
    fontSize: 16,
    fontWeight: 600,
    cursor: "pointer",
    padding: 4
  }
};

export default function LoginSheet({ open, onClose, onLogin }) {
  const [mode, setMode] = useState("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const emailRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    setError("");
    const timer = setTimeout(() => emailRef.current?.focus(), 50);
    function onKey(event) {
      if (event.key === "Escape") onClose?.();
    }
    document.addEventListener("keydown", onKey);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  if (!open) return null;

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/auth/${mode}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          mode === "signup" ? { name: name.trim(), email: email.trim(), password } : { email: email.trim(), password }
        )
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.token || !data.user) {
        setError(data.error?.message || "Something went wrong. Try again.");
        return;
      }
      onLogin?.(data.user, data.token);
      onClose?.();
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  function switchMode() {
    setMode((current) => (current === "login" ? "signup" : "login"));
    setError("");
  }

  return (
    <div style={styles.overlay} onClick={onClose}>
      <div
        style={styles.sheet}
        role="dialog"
        aria-modal="true"
        aria-label={mode === "login" ? "Sign in" : "Create account"}
        onClick={(event) => event.stopPropagation()}
      >
        <button type="button" style={styles.close} onClick={onClose} aria-label="Close">
          Close
        </button>
        <h2 style={styles.title}>{mode === "login" ? "Sign in" : "Create account"}</h2>
        <p style={styles.subtitle}>
          {mode === "login"
            ? "Predict overs, chat with fans, and ask the match."
            : "One account for predictions, chat, and the leaderboard."}
        </p>
        <form onSubmit={submit}>
          {mode === "signup" && (
            <div style={styles.field}>
              <label style={styles.label} htmlFor="login-name">
                Name
              </label>
              <input
                id="login-name"
                style={styles.input}
                value={name}
                onChange={(event) => setName(event.target.value)}
                autoComplete="name"
                required
                minLength={2}
                maxLength={60}
              />
            </div>
          )}
          <div style={styles.field}>
            <label style={styles.label} htmlFor="login-email">
              Email
            </label>
            <input
              id="login-email"
              ref={emailRef}
              style={styles.input}
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="email"
              required
            />
          </div>
          <div style={styles.field}>
            <label style={styles.label} htmlFor="login-password">
              Password
            </label>
            <input
              id="login-password"
              style={styles.input}
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete={mode === "signup" ? "new-password" : "current-password"}
              required
              minLength={mode === "signup" ? 8 : 1}
            />
          </div>
          {error && (
            <div style={styles.error} role="alert">
              {error}
            </div>
          )}
          <button
            type="submit"
            style={{ ...styles.submit, opacity: busy ? 0.6 : 1 }}
            disabled={busy}
          >
            {busy ? "Please wait..." : mode === "login" ? "Sign in" : "Create account"}
          </button>
        </form>
        <button type="button" style={styles.toggle} onClick={switchMode}>
          {mode === "login" ? "New here? Create an account" : "Already have an account? Sign in"}
        </button>
      </div>
    </div>
  );
}
