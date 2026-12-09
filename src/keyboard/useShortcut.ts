import { useEffect } from "react";
import { isActivationTarget, isTypingTarget, matches, shortcutFor, type ShortcutId } from "./shortcuts";

/** Runs `handler` for a row of the shortcut table, anywhere in the window, while the caller is mounted. */
export function useShortcut(id: ShortcutId, handler: (event: KeyboardEvent) => void, enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    const shortcut = shortcutFor(id);

    function handleKeyDown(event: KeyboardEvent) {
      if (!matches(event, shortcut)) return;
      // A handler on an element (flashcards Flip, ordering lift/drop) has already used the key.
      if (event.defaultPrevented) return;
      // Nothing behind a modal dialog may be driven from inside it.
      if (event.target instanceof Element && event.target.closest('[aria-modal="true"]')) return;
      if (!shortcut.combo.ctrl && !shortcut.combo.alt && isTypingTarget(event.target)) return;
      // Space presses a focused button, and preventing it would stop that.
      if (shortcut.combo.key === " " && isActivationTarget(event.target)) return;
      event.preventDefault(); // or the webview, or a focused button, would also act on the key
      handler(event);
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [id, handler, enabled]);
}
