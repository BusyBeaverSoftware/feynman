// The one table of global shortcuts (spec: Product Type » Keyboard and command surface, DEC-06). The help overlay
// lists it, so a row is added only by the issue that builds its action.
import type { DepthLevel } from "../activities/core/types";

export type ShortcutId =
  | "focus-query"
  | `depth-${DepthLevel}`
  | "submit"
  | "next-block"
  | "prev-block"
  | "next-lesson"
  | "prev-lesson"
  | "hint"
  | "help"
  | "open-review"
  | "narration";

interface Combo {
  key?: string; // KeyboardEvent.key, matched without case
  code?: string; // KeyboardEvent.code, where `key` depends on the keyboard layout
  ctrl?: boolean;
  alt?: boolean;
}

export interface Shortcut {
  id: ShortcutId;
  label: string;
  combo: Combo;
  description: string;
  where: "anywhere" | "home" | "reader" | "activity";
}

const depthShortcut = (depth: DepthLevel): Shortcut => ({
  // eslint-disable-next-line @typescript-eslint/restrict-template-expressions -- String() would widen the id's type
  id: `depth-${depth}`,
  label: `Alt+${String(depth)}`,
  // By code: what Alt+digit types depends on the keyboard layout.
  combo: { code: `Digit${String(depth)}`, alt: true },
  description: `Select depth level ${String(depth)} on Home`,
  where: "home",
});

export const SHORTCUTS: readonly Shortcut[] = [
  {
    id: "focus-query",
    label: "Ctrl+K",
    combo: { key: "k", ctrl: true },
    description: "Focus the Home query box from any screen",
    where: "anywhere",
  },
  depthShortcut(1),
  depthShortcut(2),
  depthShortcut(3),
  depthShortcut(4),
  depthShortcut(5),
  {
    id: "submit",
    label: "Ctrl+Enter",
    combo: { key: "Enter", ctrl: true },
    description: "Learn (Home) / submit the focused activity",
    where: "anywhere", // Home and ActivityCard each handle it
  },
  {
    id: "next-block",
    label: "J",
    combo: { key: "j" },
    description: "Next block in the lesson reader",
    where: "reader",
  },
  {
    id: "prev-block",
    label: "K",
    combo: { key: "k" },
    description: "Previous block in the lesson reader",
    where: "reader",
  },
  {
    id: "next-lesson",
    label: "Ctrl+]",
    // By code: where the bracket key sits depends on the keyboard layout.
    combo: { code: "BracketRight", ctrl: true },
    description: "Next lesson",
    where: "reader",
  },
  {
    id: "prev-lesson",
    label: "Ctrl+[",
    combo: { code: "BracketLeft", ctrl: true },
    description: "Previous lesson",
    where: "reader",
  },
  {
    id: "hint",
    label: "H",
    combo: { key: "h" },
    description: "Reveal next hint on the focused activity",
    where: "activity",
  },
  {
    id: "open-review",
    label: "Ctrl+R",
    combo: { key: "r", ctrl: true },
    description: "Open Review",
    where: "anywhere",
  },
  {
    id: "narration",
    label: "Space",
    combo: { key: " " },
    description: "Play / pause narration",
    where: "reader",
  },
  { id: "help", label: "?", combo: { key: "?" }, description: "Shortcut help overlay", where: "anywhere" },
];

export function shortcutFor(id: ShortcutId): Shortcut {
  const shortcut = SHORTCUTS.find((row) => row.id === id);
  if (!shortcut) throw new Error(`no shortcut ${id}`);
  return shortcut;
}

/** Whether the event is exactly this row's combination: an extra modifier does not match. */
export function matches(event: KeyboardEvent, { id, combo }: Shortcut): boolean {
  if (event.ctrlKey !== (combo.ctrl ?? false) || event.altKey !== (combo.alt ?? false) || event.metaKey) return false;
  // `?` needs Shift on most layouts, so Shift is ignored for that row.
  if (event.shiftKey && id !== "help") return false;
  return combo.code === undefined ? event.key.toLowerCase() === combo.key?.toLowerCase() : event.code === combo.code;
}

const TYPING_TARGETS = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), .cm-editor';

/** Whether keys pressed here belong to a control, so that a shortcut without Ctrl or Alt must leave them alone. */
export function isTypingTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(TYPING_TARGETS) !== null;
}

const ACTIVATION_TARGETS =
  'button, summary, a[href], [role="button"], [role="checkbox"], [role="radio"], [role="switch"], [role="option"], [role="tab"], [role="slider"]';

/** Whether Space pressed here activates a control, so that a shortcut on Space must leave it alone. */
export function isActivationTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(ACTIVATION_TARGETS) !== null;
}

/** A normalised name for a combination, such as "ctrl+alt+Digit1": two rows with the same one would clash. */
export function comboId({ key, code, ctrl, alt }: Combo): string {
  return [ctrl && "ctrl", alt && "alt", code ?? key?.toLowerCase()].filter(Boolean).join("+");
}
