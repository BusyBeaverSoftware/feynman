import { undo } from "@codemirror/commands";
import { language } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { CodeEditor, languageExtension } from "./CodeEditor";
import { stubLayout, typeInto, viewOf } from "./codeEditorTestUtils";

beforeAll(stubLayout);

const editor = () => screen.getByRole("textbox", { name: "Your code" });
const text = () => viewOf(editor()).state.doc.toString();
// fireEvent returns false when the event's default was prevented, which is how the editor claims a key.
const press = (key: string, keyCode: number, more: KeyboardEventInit = {}) =>
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- CodeMirror reads keyCode
  fireEvent.keyDown(editor(), { key, keyCode, ...more });
const tab = () => press("Tab", 9);
const escape = () => press("Escape", 27);
const ctrlEnter = () => press("Enter", 13, { ctrlKey: true });
const ctrlQuote = () => press("'", 222, { ctrlKey: true });

function view(props: Partial<Parameters<typeof CodeEditor>[0]> = {}) {
  return <CodeEditor label="Your code" value="x = 1" onChange={vi.fn()} {...props} />;
}

describe("CodeEditor", () => {
  it("shows the value in a textbox named by the label", () => {
    const { rerender } = render(view());
    expect(text()).toBe("x = 1");
    rerender(<CodeEditor label="Other code" value="x = 1" onChange={vi.fn()} />);
    expect(screen.getByRole("textbox", { name: "Other code" })).toBeInTheDocument();
  });
  it("reports every edit to the latest onChange", () => {
    const first = vi.fn();
    const latest = vi.fn();
    const { rerender } = render(view({ onChange: first }));
    typeInto(editor(), "y = 2");
    rerender(view({ value: "y = 2", onChange: latest }));
    typeInto(editor(), "y = 3");
    expect(first.mock.calls).toEqual([["y = 2"]]);
    expect(latest.mock.calls).toEqual([["y = 3"]]);
  });
  it("shows a new value from outside without reporting it or letting undo bring the old one back", () => {
    const onChange = vi.fn();
    const { rerender } = render(view({ onChange }));
    rerender(view({ value: "", onChange }));
    expect(text()).toBe("");
    undo(viewOf(editor()));
    expect(text()).toBe("");
    expect(onChange).not.toHaveBeenCalled();
  });
  it("indents on Tab", () => {
    const onChange = vi.fn();
    render(view({ onChange }));
    expect(tab()).toBe(false);
    expect(text()).toBe("  x = 1");
    expect(onChange).toHaveBeenCalledWith("  x = 1");
  });
  it("leaves the Tab after Escape to the browser, however late it comes", () => {
    vi.useFakeTimers();
    try {
      render(view());
      escape();
      vi.advanceTimersByTime(60_000);
      expect(tab()).toBe(true);
      expect(text()).toBe("x = 1");
    } finally {
      vi.useRealTimers();
    }
  });
  it("does so also when Escape collapses a selection", () => {
    render(view());
    viewOf(editor()).dispatch({ selection: { anchor: 0, head: 5 } });
    escape();
    expect(viewOf(editor()).state.selection.main.empty).toBe(true);
    expect(tab()).toBe(true);
    expect(text()).toBe("x = 1");
  });
  it("lets Shift+Tab out after Escape", () => {
    render(view({ value: "  x" }));
    escape();
    press("Shift", 16, { shiftKey: true });
    expect(press("Tab", 9, { shiftKey: true })).toBe(true);
    expect(text()).toBe("  x");
  });
  it("indents again after another key, or after losing focus", () => {
    render(view());
    escape();
    press("a", 65);
    expect(tab()).toBe(false);
    escape();
    fireEvent.blur(editor());
    expect(tab()).toBe(false);
    expect(text()).toBe("    x = 1");
  });
  it("leaves Ctrl+Enter to the element around it", () => {
    const onKeyDown = vi.fn();
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- stands in for the activity card
    render(<div onKeyDown={onKeyDown}>{view()}</div>);
    expect(ctrlEnter()).toBe(true);
    expect(onKeyDown).toHaveBeenCalledOnce();
    expect(text()).toBe("x = 1");
  });
  it("calls onRun on Ctrl+'", () => {
    const onRun = vi.fn();
    render(view({ onRun }));
    expect(ctrlQuote()).toBe(false);
    expect(onRun).toHaveBeenCalledOnce();
  });
  it("does nothing on Ctrl+' without onRun", () => {
    render(view());
    expect(ctrlQuote()).toBe(true);
    expect(text()).toBe("x = 1");
  });
  it("is read-only while disabled", () => {
    const onChange = vi.fn();
    const { rerender } = render(view({ disabled: true, onChange }));
    expect(editor()).toHaveAttribute("aria-readonly", "true");
    expect(editor()).toHaveAttribute("contenteditable", "false");
    tab();
    press("Enter", 13);
    press("Backspace", 8);
    expect(text()).toBe("x = 1");
    expect(onChange).not.toHaveBeenCalled();
    rerender(view({ onChange }));
    expect(editor()).toHaveAttribute("contenteditable", "true");
    tab();
    expect(onChange).toHaveBeenCalledOnce();
  });
  it("changes the highlighting with the language", () => {
    const { rerender } = render(view({ language: "python" }));
    const name = () => viewOf(editor()).state.facet(language)?.name;
    expect(name()).toBe("python");
    rerender(view({ language: "js" }));
    expect(name()).toBe("javascript");
    rerender(view({ language: "" }));
    expect(name()).toBeUndefined();
  });
  it("removes the editor on unmount", () => {
    const { unmount, container } = render(view());
    unmount();
    expect(container.querySelector(".cm-editor")).toBeNull();
  });
});

describe("languageExtension", () => {
  const nameOf = (given?: string) => EditorState.create({ extensions: languageExtension(given) }).facet(language)?.name;

  it.each([
    ["python", "python"],
    ["py", "python"],
    ["Python", "python"],
    ["javascript", "javascript"],
    ["JS", "javascript"],
    ["typescript", "typescript"],
    ["ts", "typescript"],
    ["sql", "sql"],
    ["SQL", "sql"],
  ])("highlights %s", (given, expected) => {
    expect(nameOf(given)).toBe(expected);
  });
  it.each(["", "rust", undefined])("gives plain text for %j", (given) => {
    expect(languageExtension(given)).toEqual([]);
  });
});
