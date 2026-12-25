import { inningsLabel, t } from "../i18n.js";

function stateKey(entry) {
  if (entry.paused) return "Paused";
  if (entry.status === "innings_break") return "Break";
  if (entry.status === "completed") return "Done";
  return "Live";
}

export default function MatchSwitcher({ matches = [], selectedId, onSelect, lang = "en" }) {
  if (matches.length <= 1) return null;
  return (
    <nav className="match-switcher" aria-label={t(lang, "switcher.aria")}>
      {matches.map((entry) => {
        const selected = entry.id === selectedId;
        const state = stateKey(entry);
        const label =
          t(lang, "switcher.ariaLabel", {
            teamA: entry.teams[0].name,
            teamB: entry.teams[1].name,
            code: entry.battingTeam,
            runs: entry.score.runs,
            wickets: entry.score.wickets,
            overs: entry.score.overs,
            innings: entry.innings,
            state: t(lang, `switcher.state${state}Lower`)
          }) + (selected ? t(lang, "switcher.watchingAria") : "");
        return (
          <button
            key={entry.id}
            type="button"
            className={`switcher-btn${selected ? " selected" : ""}`}
            aria-pressed={selected}
            aria-label={label}
            onClick={() => onSelect(entry.id)}
          >
            <span className="switcher-top">
              <span className="switcher-teams">
                {entry.teams[0].code} v {entry.teams[1].code}
              </span>
              <span className={`switcher-state${state === "Live" ? " live" : ""}`}>
                <span className="switcher-dot" aria-hidden="true" />
                {t(lang, `switcher.state${state}`)}
              </span>
            </span>
            <span className="switcher-score">
              {entry.battingTeam} {entry.score.runs}/{entry.score.wickets}
              <span className="switcher-overs">{t(lang, "switcher.overs", { overs: entry.score.overs })}</span>
            </span>
            <span className="switcher-meta">
              {inningsLabel(lang, entry.innings)}
              {selected ? t(lang, "switcher.watchingSuffix") : ""}
            </span>
          </button>
        );
      })}
    </nav>
  );
}
