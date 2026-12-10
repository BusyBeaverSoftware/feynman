// For tests that mount CodeEditor.
import { EditorView } from "@codemirror/view";
import { act } from "@testing-library/react";

/** jsdom does no layout, and CodeMirror measures text through ranges. */
export function stubLayout() {
  Range.prototype.getClientRects = () => Object.assign([], { item: () => null });
  Range.prototype.getBoundingClientRect = () => new DOMRect();
}

/** The view behind the element with the editor's accessible name. */
export function viewOf(element: HTMLElement): EditorView {
  const view = EditorView.findFromDOM(element);
  if (!view) throw new Error("not a CodeMirror editor");
  return view;
}

/** Replaces the whole text, as an edit by the learner would. */
export function typeInto(element: HTMLElement, text: string) {
  const view = viewOf(element);
  act(() => {
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
  });
}
