import { afterEach, describe, expect, it, vi } from "vitest";
import { installTheme, resolveTheme, setThemePreference } from "./theme";

/** A stand-in for the system's prefers-color-scheme query that the test can flip. */
function fakeSystem(prefersDark: boolean) {
  const listeners = new Set<() => void>();
  const query = {
    matches: prefersDark,
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  };
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => query),
  );
  return {
    listeners,
    switchTo(dark: boolean) {
      query.matches = dark;
      listeners.forEach((listener) => {
        listener();
      });
    },
  };
}

const shown = () => document.documentElement.dataset.theme;

let uninstall: (() => void) | undefined;
afterEach(() => {
  uninstall?.();
  uninstall = undefined;
  setThemePreference("system");
  vi.unstubAllGlobals();
});

describe("resolveTheme", () => {
  it("follows the system only when the preference is system", () => {
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
  });
});

describe("installTheme", () => {
  it("starts in the system's theme", () => {
    fakeSystem(true);
    uninstall = installTheme();
    expect(shown()).toBe("dark");
  });

  it("switches when the system switches, without a restart", () => {
    const system = fakeSystem(false);
    uninstall = installTheme();
    expect(shown()).toBe("light");
    system.switchTo(true);
    expect(shown()).toBe("dark");
    system.switchTo(false);
    expect(shown()).toBe("light");
  });

  it("keeps a chosen theme when the system switches, and follows it again on system", () => {
    const system = fakeSystem(false);
    uninstall = installTheme();
    setThemePreference("light");
    system.switchTo(true);
    expect(shown()).toBe("light");
    setThemePreference("system");
    expect(shown()).toBe("dark");
  });

  it("stops listening once uninstalled", () => {
    const system = fakeSystem(false);
    installTheme()();
    expect(system.listeners.size).toBe(0);
  });

  it("falls back to light where there is no matchMedia", () => {
    vi.stubGlobal("matchMedia", undefined);
    uninstall = installTheme();
    expect(shown()).toBe("light");
  });
});
