// The `?` overlay: one row per entry of the shortcut table.
import { useEffect, useId, useRef } from "react";
import { SHORTCUTS } from "./shortcuts";

export function ShortcutHelp({ onClose }: { onClose: () => void }) {
  const titleId = useId();
  const closeButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const previous = document.activeElement;
    closeButton.current?.focus();
    return () => {
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, []);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      } else if (event.key === "Tab") {
        // Close is the only control, so focus stays on it. `<dialog>.showModal()` is not available in jsdom.
        event.preventDefault();
        closeButton.current?.focus();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [onClose]);

  return (
    // The dialog covers the window, so that a click anywhere on it keeps focus inside.
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      tabIndex={-1}
      style={{ position: "fixed", inset: 0, overflow: "auto", padding: "1.5rem", background: "Canvas" }}
    >
      <h2 id={titleId}>Keyboard shortcuts</h2>
      <table>
        <thead>
          <tr>
            <th scope="col">Keys</th>
            <th scope="col">Action</th>
          </tr>
        </thead>
        <tbody>
          {SHORTCUTS.map(({ id, label, description }) => (
            <tr key={id}>
              <td>
                <kbd>{label}</kbd>
              </td>
              <td>{description}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <button ref={closeButton} type="button" onClick={onClose}>
        Close
      </button>
    </div>
  );
}
