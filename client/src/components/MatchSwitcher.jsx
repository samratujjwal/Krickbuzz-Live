function stateLabel(entry) {
  if (entry.paused) return "PAUSED";
  if (entry.status === "innings_break") return "BREAK";
  if (entry.status === "completed") return "DONE";
  return "LIVE";
}

export default function MatchSwitcher({ matches = [], selectedId, onSelect }) {
  if (matches.length <= 1) return null;
  return (
    <nav className="match-switcher" aria-label="Live matches">
      {matches.map((entry) => {
        const selected = entry.id === selectedId;
        const state = stateLabel(entry);
        const label =
          `${entry.teams[0].name} versus ${entry.teams[1].name}. ` +
          `${entry.battingTeam} ${entry.score.runs} for ${entry.score.wickets} ` +
          `after ${entry.score.overs} overs, innings ${entry.innings}. ${state.toLowerCase()}.` +
          (selected ? " Currently watching." : "");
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
              <span className={`switcher-state${state === "LIVE" ? " live" : ""}`}>
                <span className="switcher-dot" aria-hidden="true" />
                {state}
              </span>
            </span>
            <span className="switcher-score">
              {entry.battingTeam} {entry.score.runs}/{entry.score.wickets}
              <span className="switcher-overs"> ({entry.score.overs} ov)</span>
            </span>
            <span className="switcher-meta">
              {entry.innings === 1 ? "1st" : "2nd"} innings
              {selected ? " · Watching" : ""}
            </span>
          </button>
        );
      })}
    </nav>
  );
}
