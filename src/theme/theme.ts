// Which theme the window shows (spec: Style & Feel » Feel and comparables): the system's by default, or the
// one chosen in Settings. tokens.css keys its dark colours off data-theme="dark" on <html>.
import type { Theme } from "../ipc/settings";

export type ResolvedTheme = "light" | "dark";

const DARK_QUERY = "(prefers-color-scheme: dark)";

export function resolveTheme(preference: Theme, systemPrefersDark: boolean): ResolvedTheme {
  if (preference === "system") return systemPrefersDark ? "dark" : "light";
  return preference;
}

let preference: Theme = "system";
let query: MediaQueryList | undefined;

function apply() {
  document.documentElement.dataset.theme = resolveTheme(preference, query?.matches ?? false);
}

/**
 * Sets the theme now and follows the system's light/dark setting from then on, so switching it in the
 * desktop applies without a restart. Returns a function that stops following it.
 */
export function installTheme(): () => void {
  // WebKitGTK answers this from the GTK colour scheme; jsdom has no matchMedia at all.
  query = typeof window.matchMedia === "function" ? window.matchMedia(DARK_QUERY) : undefined;
  const current = query;
  current?.addEventListener("change", apply);
  apply();
  return () => {
    current?.removeEventListener("change", apply);
    if (query === current) query = undefined;
  };
}

/** The ui.theme setting: applies at once, and "system" goes back to following the desktop. */
export function setThemePreference(next: Theme) {
  preference = next;
  apply();
}
