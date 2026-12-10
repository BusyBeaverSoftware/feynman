// The shared CodeMirror 6 editor (spec: Scope & Budget » Activity: code lab).
import { defaultKeymap, history, historyKeymap, indentWithTab, simplifySelection } from "@codemirror/commands";
import { javascript } from "@codemirror/lang-javascript";
import { python } from "@codemirror/lang-python";
import { sql } from "@codemirror/lang-sql";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { Annotation, Compartment, EditorState, Transaction, type Extension } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { useEffect, useRef } from "react";

interface CodeEditorProps {
  value: string;
  onChange: (text: string) => void;
  /** The accessible name of the editor. */
  label: string;
  /** Chooses the highlighting; see `languageExtension`. */
  language?: string;
  disabled?: boolean;
  /** Called on Ctrl+'. */
  onRun?: () => void;
}

/** The highlighting for a language name; anything unknown is plain text. */
export function languageExtension(language?: string): Extension {
  switch (language?.trim().toLowerCase()) {
    case "python":
    case "py":
      return python();
    case "javascript":
    case "js":
      return javascript();
    case "typescript":
    case "ts":
      return javascript({ typescript: true });
    case "sql":
      return sql();
    default:
      return [];
  }
}

// Theme tokens only, so that both themes come for free.
const highlighting = syntaxHighlighting(
  HighlightStyle.define([
    { tag: tags.keyword, color: "var(--color-accent)", fontWeight: "600" },
    { tag: [tags.string, tags.regexp], color: "var(--color-partial)" },
    { tag: [tags.number, tags.bool, tags.null], color: "var(--color-incorrect)" },
    { tag: tags.comment, color: "var(--color-text-muted)", fontStyle: "italic" },
  ]),
);

const theme = EditorView.theme({
  "&": {
    backgroundColor: "var(--color-surface)",
    border: "1px solid var(--color-control-border)",
    borderRadius: "var(--radius)",
  },
  "&.cm-focused": { outline: "var(--focus-ring-width) solid var(--color-focus)", outlineOffset: "2px" },
  ".cm-scroller": { fontFamily: "var(--font-mono)" },
  // About the ten rows of a textarea.
  ".cm-content": { minHeight: "16em", caretColor: "var(--color-text)" },
  '.cm-content[aria-readonly="true"]': {
    backgroundColor: "var(--color-surface-sunken)",
    color: "var(--color-disabled-text)",
  },
});

// Marks the transaction that brings in a new `value`, which must not be reported back as an edit.
const fromOutside = Annotation.define<boolean>();

const labelled = new Compartment();
const highlighted = new Compartment();
const locked = new Compartment();

export function CodeEditor({ value, onChange, label, language, disabled = false, onRun }: CodeEditorProps) {
  const parent = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  // The editor lives longer than one render, so it reads the callbacks from here.
  const callbacks = useRef({ onChange, onRun });
  useEffect(() => {
    callbacks.current = { onChange, onRun };
  });

  // Created once; the effects below, which also run on mount, fill it in.
  useEffect(() => {
    if (!parent.current) return;
    const view = new EditorView({
      parent: parent.current,
      extensions: [
        history(),
        keymap.of([
          {
            // Lets the next Tab move focus out. CodeMirror does this by itself only for two seconds, and not
            // when Escape also collapses a selection.
            key: "Escape",
            run: (target) => {
              simplifySelection(target);
              target.setTabFocusMode(Number.MAX_SAFE_INTEGER); // until a key other than Tab is pressed
              return true;
            },
          },
          {
            key: "Mod-'",
            run: () => {
              callbacks.current.onRun?.();
              return callbacks.current.onRun !== undefined;
            },
          },
          // Ctrl+Enter belongs to the activity card around the editor (Check).
          ...defaultKeymap.filter((binding) => binding.key !== "Mod-Enter"),
          ...historyKeymap,
          indentWithTab,
        ]),
        EditorView.domEventHandlers({
          // Coming back to the editor, Tab indents again.
          blur: (_event, target) => {
            target.setTabFocusMode(false);
          },
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !update.transactions.some((t) => t.annotation(fromOutside))) {
            callbacks.current.onChange(update.state.doc.toString());
          }
        }),
        EditorView.lineWrapping,
        theme,
        highlighting,
        labelled.of([]),
        highlighted.of([]),
        locked.of([]),
      ],
    });
    editor.current = view;
    return () => {
      view.destroy();
      editor.current = null;
    };
  }, []);

  useEffect(() => {
    editor.current?.dispatch({
      effects: labelled.reconfigure(EditorView.contentAttributes.of({ "aria-label": label })),
    });
  }, [label]);

  useEffect(() => {
    editor.current?.dispatch({ effects: highlighted.reconfigure(languageExtension(language)) });
  }, [language]);

  useEffect(() => {
    editor.current?.dispatch({
      effects: locked.reconfigure([EditorState.readOnly.of(disabled), EditorView.editable.of(!disabled)]),
    });
  }, [disabled]);

  useEffect(() => {
    const view = editor.current;
    if (!view || view.state.doc.toString() === value) return;
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: value },
      annotations: [fromOutside.of(true), Transaction.addToHistory.of(false)],
    });
  }, [value]);

  return <div ref={parent} />;
}
