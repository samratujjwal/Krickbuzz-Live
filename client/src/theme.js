export const THEME_KEY = "krikbuzz-theme";
export const THEMES = ["light", "dark"];

export function isValidTheme(value) {
  return value === "light" || value === "dark";
}

export function resolveTheme(stored, prefersDark) {
  if (isValidTheme(stored)) return stored;
  return prefersDark ? "dark" : "light";
}

export function nextTheme(theme) {
  return theme === "dark" ? "light" : "dark";
}

export function readStoredTheme(storage) {
  try {
    const value = storage?.getItem(THEME_KEY);
    return isValidTheme(value) ? value : null;
  } catch {
    return null;
  }
}

export function persistTheme(storage, theme) {
  if (!isValidTheme(theme)) return false;
  try {
    storage?.setItem(THEME_KEY, theme);
    return Boolean(storage);
  } catch {
    return false;
  }
}

export function shouldFollowSystem(storage) {
  return readStoredTheme(storage) === null;
}

export function systemPrefersDark(matchMediaFn) {
  try {
    return Boolean(matchMediaFn?.("(prefers-color-scheme: dark)")?.matches);
  } catch {
    return false;
  }
}

export function initialTheme(options) {
  const { storage, matchMediaFn, rootTheme } = options || {};
  if (isValidTheme(rootTheme)) return rootTheme;
  return resolveTheme(readStoredTheme(storage), systemPrefersDark(matchMediaFn));
}

export function applyTheme(theme, root) {
  if (!isValidTheme(theme) || !root || !root.dataset) return false;
  try {
    root.dataset.theme = theme;
    return true;
  } catch {
    return false;
  }
}
