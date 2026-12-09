import { fireEvent, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  comboId,
  isActivationTarget,
  isTypingTarget,
  matches,
  SHORTCUTS,
  shortcutFor,
  type ShortcutId,
} from "./shortcuts";
import { useShortcut } from "./useShortcut";

const keydown = (init: KeyboardEventInit) => new KeyboardEvent("keydown", init);

/** Adds the markup to the page and returns its element marked `data-target`, or else its first one. */
function mount(html: string): Element {
  document.body.innerHTML = html;
  const target = document.querySelector("[data-target]") ?? document.body.firstElementChild;
  if (!target) throw new Error("nothing was mounted");
  return target;
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("SHORTCUTS", () => {
  it("has exactly the rows whose actions exist", () => {
    expect(SHORTCUTS.map(({ label }) => label)).toEqual([
      "Ctrl+K",
      "Alt+1",
      "Alt+2",
      "Alt+3",
      "Alt+4",
      "Alt+5",
      "Ctrl+Enter",
      "J",
      "K",
      "Ctrl+]",
      "Ctrl+[",
      "H",
      "Ctrl+R",
      "Space",
      "?",
    ]);
  });

  it("gives no two entries the same key combination", () => {
    const combos = SHORTCUTS.map(({ combo }) => comboId(combo));
    expect(combos.filter((combo, index) => combos.indexOf(combo) !== index)).toEqual([]);
  });

  it("gives no two entries the same id", () => {
    expect(new Set(SHORTCUTS.map(({ id }) => id)).size).toBe(SHORTCUTS.length);
  });
});

describe("comboId", () => {
  it("normalises modifiers and the case of a key", () => {
    expect(comboId({ code: "Digit1", alt: true, ctrl: true })).toBe("ctrl+alt+Digit1");
    expect(comboId({ key: "K", ctrl: true })).toBe(comboId({ key: "k", ctrl: true }));
    expect(comboId({ key: "k" })).not.toBe(comboId({ key: "k", ctrl: true }));
  });
});

describe("matches", () => {
  it.each<[ShortcutId, KeyboardEventInit, boolean]>([
    ["focus-query", { key: "k", ctrlKey: true }, true],
    ["focus-query", { key: "k" }, false],
    ["focus-query", { key: "k", ctrlKey: true, shiftKey: true }, false],
    ["prev-block", { key: "k" }, true],
    ["prev-block", { key: "K" }, true], // Caps Lock
    ["prev-block", { key: "K", shiftKey: true }, false],
    ["prev-block", { key: "k", ctrlKey: true }, false],
    ["prev-block", { key: "k", metaKey: true }, false],
    ["depth-3", { key: "#", code: "Digit3", altKey: true }, true],
    ["depth-3", { key: "3", code: "Digit3" }, false],
    ["depth-3", { key: "3", code: "Digit4", altKey: true }, false],
    ["submit", { key: "Enter", ctrlKey: true }, true],
    ["help", { key: "?", shiftKey: true }, true],
    ["help", { key: "?" }, true],
    ["help", { key: "/" }, false],
  ])("%s with %j: %s", (id, init, expected) => {
    expect(matches(keydown(init), shortcutFor(id))).toBe(expected);
  });
});

const TYPING = [
  '<input type="text">',
  '<input type="radio">',
  "<textarea></textarea>",
  "<select></select>",
  '<div contenteditable="true"></div>',
  "<div contenteditable><span data-target></span></div>",
  '<div class="cm-editor"><div data-target></div></div>',
];

describe("isTypingTarget", () => {
  it.each(TYPING)("is true in %s", (html) => {
    expect(isTypingTarget(mount(html))).toBe(true);
  });

  it.each(["<button></button>", "<div></div>", '<div contenteditable="false"></div>'])("is false for %s", (html) => {
    expect(isTypingTarget(mount(html))).toBe(false);
  });

  it("is false without an element", () => {
    expect(isTypingTarget(window)).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });
});

describe("isActivationTarget", () => {
  it.each(["<button></button>", "<summary></summary>", '<a href="#x"></a>', '<div role="switch"></div>'])(
    "is true for %s",
    (html) => {
      expect(isActivationTarget(mount(html))).toBe(true);
    },
  );

  it("is true inside a button, and false for plain content", () => {
    expect(isActivationTarget(mount("<button><span data-target></span></button>"))).toBe(true);
    expect(isActivationTarget(mount("<div></div>"))).toBe(false);
    expect(isActivationTarget(null)).toBe(false);
  });
});

describe("useShortcut", () => {
  it("leaves a key alone that an element handler already prevented", () => {
    const handler = vi.fn();
    renderHook(() => {
      useShortcut("next-block", handler);
    });
    const target = mount("<div></div>");
    target.addEventListener("keydown", (event) => {
      event.preventDefault();
    });
    fireEvent.keyDown(target, { key: "j" });
    expect(handler).not.toHaveBeenCalled();
  });

  it("runs the Space shortcut on plain content, but not on a button, which Space must press", () => {
    const handler = vi.fn();
    renderHook(() => {
      useShortcut("narration", handler);
    });
    expect(fireEvent.keyDown(mount("<button></button>"), { key: " " })).toBe(true);
    expect(handler).not.toHaveBeenCalled();
    expect(fireEvent.keyDown(document.body, { key: " " })).toBe(false);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it.each<[ShortcutId, KeyboardEventInit]>([
    ["next-block", { key: "j" }],
    ["prev-block", { key: "k" }],
    ["help", { key: "?", shiftKey: true }],
  ])("leaves %s alone wherever the learner is typing", (id, init) => {
    const handler = vi.fn();
    renderHook(() => {
      useShortcut(id, handler);
    });

    for (const html of TYPING) expect(fireEvent.keyDown(mount(html), init)).toBe(true);
    expect(handler).not.toHaveBeenCalled();

    expect(fireEvent.keyDown(document.body, init)).toBe(false); // default prevented
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("runs a shortcut with Ctrl while the learner is typing", () => {
    const handler = vi.fn();
    renderHook(() => {
      useShortcut("focus-query", handler);
    });

    fireEvent.keyDown(mount("<textarea></textarea>"), { key: "k", ctrlKey: true });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("does nothing from inside a modal dialog", () => {
    const handler = vi.fn();
    renderHook(() => {
      useShortcut("focus-query", handler);
    });

    fireEvent.keyDown(mount('<div aria-modal="true"><button data-target></button></div>'), { key: "k", ctrlKey: true });
    expect(handler).not.toHaveBeenCalled();
  });

  it("stops listening when disabled or unmounted", () => {
    const handler = vi.fn();
    const hook = renderHook(
      ({ enabled }) => {
        useShortcut("next-block", handler, enabled);
      },
      { initialProps: { enabled: false } },
    );
    expect(fireEvent.keyDown(document.body, { key: "j" })).toBe(true);

    hook.rerender({ enabled: true });
    hook.unmount();
    fireEvent.keyDown(document.body, { key: "j" });
    expect(handler).not.toHaveBeenCalled();
  });
});
