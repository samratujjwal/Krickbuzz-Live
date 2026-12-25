import { nextTheme } from "../theme.js";
import { t } from "../i18n.js";

function SunIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      focusable="false"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </svg>
  );
}

function MoonIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      focusable="false"
      aria-hidden="true"
    >
      <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
    </svg>
  );
}

export default function ThemeToggle({ theme, onToggle, lang = "en" }) {
  const target = nextTheme(theme);
  return (
    <button
      type="button"
      className="theme-toggle-btn"
      role="switch"
      aria-checked={theme === "dark"}
      aria-label={t(lang, "theme.switchAria", { theme: t(lang, target === "dark" ? "theme.nameDark" : "theme.nameLight") })}
      title={t(lang, "theme.switchAria", { theme: t(lang, target === "dark" ? "theme.nameDark" : "theme.nameLight") })}
      onClick={() => onToggle?.(target)}
    >
      <span className="theme-toggle-icon" aria-hidden="true">
        {theme === "dark" ? <SunIcon /> : <MoonIcon />}
      </span>
      <span className="theme-toggle-label">{t(lang, theme === "dark" ? "theme.light" : "theme.dark")}</span>
    </button>
  );
}
