import { useEffect, useRef, useState } from "react";
import { inningsLabel, messageText, t } from "../i18n.js";

export const REACTION_KINDS = [
  { kind: "clap", label: "Clap" },
  { kind: "fire", label: "Fire" },
  { kind: "shock", label: "Shock" },
  { kind: "heart", label: "Heart" }
];

export function emptyCounts() {
  return { clap: 0, fire: 0, shock: 0, heart: 0 };
}

export function reactionOver(match) {
  const legalBalls = match && match.score ? Number(match.score.legalBalls) || 0 : 0;
  return Math.min(Math.max(Math.floor(legalBalls / 6) + 1, 1), 20);
}

function mergeCounts(current, incoming) {
  const merged = { ...current };
  for (const { kind } of REACTION_KINDS) {
    const value = Number(incoming ? incoming[kind] : 0);
    if (Number.isFinite(value) && value > merged[kind]) merged[kind] = Math.trunc(value);
  }
  return merged;
}

function ClapIcon() {
  const hand =
    "M9 21c-2.6 0-4.5-2-4.5-4.6V9.8c0-.9.7-1.6 1.6-1.6.5 0 1 .3 1.3.7V6.1c0-.9.7-1.6 1.6-1.6s1.6.7 1.6 1.6v5.1c0 .5.4.9.9.9s.9-.4.9-.9V8.4c0-.9.7-1.6 1.6-1.6s1.6.7 1.6 1.6v7c0 2.6-2 4.6-4.6 4.6H9z";
  return (
    <svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        d="M12 1.8v2.4M7.6 2.8l1.2 2M16.4 2.8l-1.2 2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <g transform="translate(-3.4 1.6)">
        <path d={hand} fill="currentColor" stroke="var(--card)" strokeWidth="1" />
      </g>
      <g transform="translate(27.4 1.6) scale(-1 1)">
        <path d={hand} fill="currentColor" stroke="var(--card)" strokeWidth="1" />
      </g>
    </svg>
  );
}

function FireIcon() {
  return (
    <svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        d="M12 2c.6 3.2-.8 5-2.3 6.7C8.2 10.4 7 12 7 14.2A5 5 0 0 0 17 14.2c0-1.7-.7-3-1.6-4.3-.3 1-.9 1.8-1.8 2.3.3-3.4-.4-7-1.6-10.2z"
        fill="currentColor"
      />
      <path
        d="M12 18.6a2.4 2.4 0 0 1-2.4-2.4c0-1.2.8-2.1 1.4-2.9.4-.5.7-.9 1-1.4.3.5.6.9 1 1.4.6.8 1.4 1.7 1.4 2.9A2.4 2.4 0 0 1 12 18.6z"
        fill="var(--card)"
      />
    </svg>
  );
}

function ShockIcon() {
  return (
    <svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M13 2 4.5 13.5H11L9.5 22 19 10h-6.5L13 2z" fill="currentColor" />
    </svg>
  );
}

function HeartIcon() {
  return (
    <svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        d="M12 21C7 16.8 3.5 13.4 3.5 9.6A4.6 4.6 0 0 1 8.1 5c1.6 0 3.1.8 3.9 2.1C12.8 5.8 14.3 5 15.9 5a4.6 4.6 0 0 1 4.6 4.6c0 3.8-3.5 7.2-8.5 11.4z"
        fill="currentColor"
      />
    </svg>
  );
}

const ICONS = {
  clap: ClapIcon,
  fire: FireIcon,
  shock: ShockIcon,
  heart: HeartIcon
};

export default function ReactionBar({ matchId, match, user, token, liveReactions, onSignIn, lang = "en" }) {
  const over = reactionOver(match);
  const matchNumber = match ? match.matchNumber : null;
  const innings = match ? match.innings : null;
  const scopeKey = `${matchId}:${matchNumber}:${innings}:${over}`;
  const [counts, setCounts] = useState(emptyCounts);
  const [message, setMessage] = useState("");
  const [tapped, setTapped] = useState({ kind: "", nonce: 0 });
  const scopeRef = useRef(scopeKey);
  scopeRef.current = scopeKey;

  useEffect(() => {
    let alive = true;
    setCounts(emptyCounts());
    setMessage("");
    fetch(`/api/matches/${matchId}/reactions`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!alive || !data || !data.counts) return;
        if (scopeRef.current !== scopeKey) return;
        if (
          data.matchId !== matchId ||
          data.matchNumber !== matchNumber ||
          data.innings !== innings ||
          data.over !== over
        ) {
          return;
        }
        setCounts((current) => mergeCounts(current, data.counts));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [matchId, matchNumber, innings, over, scopeKey]);

  useEffect(() => {
    if (!liveReactions || !liveReactions.counts) return;
    if (
      liveReactions.matchId !== matchId ||
      liveReactions.matchNumber !== matchNumber ||
      liveReactions.innings !== innings ||
      liveReactions.over !== over
    ) {
      return;
    }
    setCounts((current) => mergeCounts(current, liveReactions.counts));
  }, [liveReactions, matchId, matchNumber, innings, over]);

  async function react(kind) {
    if (!user || !token) {
      if (onSignIn) onSignIn();
      return;
    }
    setTapped((current) => ({ kind, nonce: current.nonce + 1 }));
    setMessage("");
    const tappedScope = scopeKey;
    try {
      const res = await fetch(`/api/matches/${matchId}/reactions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ kind })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.counts) {
        if (scopeRef.current === tappedScope) {
          setCounts((current) => mergeCounts(current, data.counts));
        }
      } else if (res.status === 401) {
        setMessage({ key: "reactions.sessionExpired" });
        if (onSignIn) onSignIn();
      } else if (res.status === 429) {
        setMessage(data.error?.message || { key: "reactions.tooMany" });
      } else {
        setMessage(data.error?.message || { key: "reactions.fail" });
      }
    } catch {
      setMessage({ key: "reactions.connFail" });
    }
  }

  return (
    <section className="card reaction-card" aria-label={t(lang, "reactions.title")}>
      <div className="reaction-head">
        <h2>{t(lang, "reactions.title")}</h2>
        <span className="reaction-scope">
          {t(lang, "reactions.scope", { innings: inningsLabel(lang, innings), over })}
        </span>
      </div>
      <div className="reaction-row" role="group" aria-label={t(lang, "reactions.groupAria")}>
        {REACTION_KINDS.map(({ kind }) => {
          const Icon = ICONS[kind];
          const count = counts[kind] || 0;
          return (
            <button
              key={kind}
              type="button"
              className={`reaction-btn reaction-${kind}`}
              aria-label={t(lang, "reactions.btnAria", { label: t(lang, `reaction.${kind}`), count })}
              onClick={() => react(kind)}
            >
              <span
                key={tapped.kind === kind ? tapped.nonce : 0}
                className={`reaction-icon${tapped.kind === kind && tapped.nonce > 0 ? " tapped" : ""}`}
              >
                <Icon />
              </span>
              <span className="reaction-count">{count}</span>
              <span className="reaction-label">{t(lang, `reaction.${kind}`)}</span>
            </button>
          );
        })}
      </div>
      {!user && <p className="reaction-note">{t(lang, "reactions.guest")}</p>}
      {message && (
        <p className="reaction-message" role="status">
          {messageText(lang, message)}
        </p>
      )}
    </section>
  );
}
