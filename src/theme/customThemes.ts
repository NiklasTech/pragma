import type { Theme } from "./types";

const STORAGE_KEY = "pragma.themes.custom";

function readStorage(): Record<string, Theme> {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, Theme>;
    return parsed ?? {};
  } catch {
    return {};
  }
}

export function loadCustomThemes(): Record<string, Theme> {
  return readStorage();
}
