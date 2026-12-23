import { useRef } from "react";

export const TABS = [
  { id: "live", label: "Live" },
  { id: "scorecard", label: "Scorecard" },
  { id: "stats", label: "Stats" },
  { id: "predict", label: "Predict" },
  { id: "chat", label: "Chat" }
];

export function isTabId(value) {
  return TABS.some((tab) => tab.id === value);
}

export function parseTabHash(hash) {
  if (!hash || typeof hash !== "string") return "live";
  const cleaned = hash.replace(/^#\/?/, "").trim().toLowerCase();
  return isTabId(cleaned) ? cleaned : "live";
}

export function tabHash(tabId) {
  return `#${isTabId(tabId) ? tabId : "live"}`;
}

export function nextTabId(currentId, key) {
  const index = TABS.findIndex((tab) => tab.id === currentId);
  if (index < 0) return null;
  if (key === "ArrowRight") return TABS[(index + 1) % TABS.length].id;
  if (key === "ArrowLeft") return TABS[(index - 1 + TABS.length) % TABS.length].id;
  if (key === "Home") return TABS[0].id;
  if (key === "End") return TABS[TABS.length - 1].id;
  return null;
}

function TabIcon({ tabId }) {
  const common = {
    viewBox: "0 0 24 24",
    width: 22,
    height: 22,
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 2,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    "aria-hidden": true,
    focusable: false
  };
  if (tabId === "live") {
    return (
      <svg {...common}>
        <polyline points="2 12 7 12 10 5 14 19 17 12 22 12" />
      </svg>
    );
  }
  if (tabId === "scorecard") {
    return (
      <svg {...common}>
        <rect x="4" y="3" width="16" height="18" rx="2" />
        <line x1="8" y1="8" x2="16" y2="8" />
        <line x1="8" y1="12" x2="16" y2="12" />
        <line x1="8" y1="16" x2="13" y2="16" />
      </svg>
    );
  }
  if (tabId === "stats") {
    return (
      <svg {...common}>
        <line x1="4" y1="20" x2="20" y2="20" />
        <rect x="6" y="12" width="3" height="8" />
        <rect x="11" y="7" width="3" height="13" />
        <rect x="16" y="10" width="3" height="10" />
      </svg>
    );
  }
  if (tabId === "predict") {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="9" />
        <circle cx="12" cy="12" r="5" />
        <circle cx="12" cy="12" r="1" fill="currentColor" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <path d="M21 12a8 8 0 0 1-8 8H4l-1 1V12a8 8 0 0 1 8-8h2a8 8 0 0 1 8 8z" />
      <line x1="8" y1="11" x2="16" y2="11" />
      <line x1="8" y1="15" x2="13" y2="15" />
    </svg>
  );
}

export default function TabBar({ activeTab, onSelect }) {
  const buttonRefs = useRef({});
  const tabbableTabId = isTabId(activeTab) ? activeTab : TABS[0].id;

  function handleKeyDown(event, tabId) {
    const next = nextTabId(tabId, event.key);
    if (!next) return;
    event.preventDefault();
    onSelect(next);
    const button = buttonRefs.current[next];
    if (button) button.focus();
  }

  return (
    <div className="tab-bar" role="tablist" aria-label="Match centre">
      {TABS.map((tab) => {
        const selected = tab.id === activeTab;
        return (
          <button
            key={tab.id}
            ref={(node) => {
              buttonRefs.current[tab.id] = node;
            }}
            type="button"
            role="tab"
            id={`tab-${tab.id}`}
            aria-selected={selected}
            aria-controls={`panel-${tab.id}`}
            tabIndex={tab.id === tabbableTabId ? 0 : -1}
            className={`tab-btn${selected ? " selected" : ""}`}
            onClick={() => onSelect(tab.id)}
            onKeyDown={(event) => handleKeyDown(event, tab.id)}
          >
            <span className="tab-icon">
              <TabIcon tabId={tab.id} />
            </span>
            <span className="tab-label">{tab.label}</span>
          </button>
        );
      })}
    </div>
  );
}
