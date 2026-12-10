// The answer area of a code lab: the instructions, a tab and editor per editable file, Run and its output, Reset file,
// the tests and, once earned, the reference solution (spec: Scope & Budget » Activity: code lab).
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { Markdown } from "../../lesson/Markdown";
import { CodeEditor } from "../core/CodeEditor";
import { OutcomeIcon } from "../core/OutcomeBadge";
import type { ActivityViewProps, ItemResult } from "../core/types";
import { submittedFiles } from "./grade";
import { filesByPath, type CodeLabContent, type CodeLabResponse } from "./schema";

const STREAMS = ["stdout", "stderr"] as const;
const NO_OUTPUT = { stdout: "", stderr: "" };
const ATTEMPTS_BEFORE_SOLUTION = 3;

type Props = ActivityViewProps<CodeLabContent, CodeLabResponse>;

/** After a passing attempt or 3 attempts. By `rawScore`, so that the hint penalty cannot hide it. */
function maySeeSolution(history: Props["history"]): boolean {
  const scores = history?.gradedRawScores ?? [];
  return scores.length >= ATTEMPTS_BEFORE_SOLUTION || scores.some((score) => score >= 0.999);
}

function TestStatus({ item }: { item: ItemResult | undefined }) {
  if (!item) return <span>Not run yet</span>;
  const outcome = item.correct ? "correct" : "incorrect";
  return (
    <span className={`outcome-mark outcome-mark--${outcome}`}>
      <OutcomeIcon outcome={outcome} /> <strong>{item.correct ? "Passed" : "Failed"}</strong>
    </span>
  );
}

export function CodeLabView(props: Props) {
  const { content, response, mode, busy, result, labs, history } = props;
  const disabled = busy || mode !== "answering";
  const editable = content.files.filter((file) => file.editable);
  const [activeIndex, setActiveIndex] = useState(0);
  const active = editable[activeIndex];
  const files = filesByPath(submittedFiles(content, response));

  const [output, setOutput] = useState(NO_OUTPUT);
  const [running, setRunning] = useState(false);
  const [runProblem, setRunProblem] = useState<string>();
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const id = useId();
  const tabId = (index: number) => `${id}-tab-${String(index)}`;
  const panelId = `${id}-panel`;
  // A run ends later, so it reads the props of that moment: the learner may have gone on typing.
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });

  async function run() {
    if (!labs || disabled || running) return;
    setRunning(true);
    setOutput(NO_OUTPUT);
    setRunProblem(undefined);
    try {
      const { timedOut } = await labs.run({
        runtime: content.language,
        files,
        setup: content.sqlSetup,
        entry: content.entry,
        onOutput: (stream, chunk) => {
          setOutput((previous) => ({ ...previous, [stream]: previous[stream] + chunk }));
        },
      });
      if (timedOut) setRunProblem("The run timed out.");
    } catch (error) {
      setRunProblem(`The run failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    setRunning(false);
    const current = latest.current;
    // An attempt submitted during the run is already saved.
    if (current.mode !== "answering" || current.busy) return;
    current.onChange({ ...current.response, runs: current.response.runs + 1 });
  }

  function setFile(path: string, text: string) {
    props.onChange({ ...response, files: { ...response.files, [path]: text } });
  }

  function handleTabKeyDown(event: KeyboardEvent) {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const next = (activeIndex + step + editable.length) % editable.length;
    setActiveIndex(next);
    tabs.current[next]?.focus();
  }

  return (
    <section aria-label="Code lab">
      <Markdown text={content.instructions} />
      <div role="tablist" aria-label="Files">
        {editable.map((file, index) => (
          <button
            key={file.path}
            ref={(element) => {
              tabs.current[index] = element;
            }}
            type="button"
            role="tab"
            id={tabId(index)}
            aria-selected={index === activeIndex}
            aria-controls={panelId}
            tabIndex={index === activeIndex ? 0 : -1}
            style={{ fontWeight: index === activeIndex ? 600 : undefined }}
            onClick={() => {
              setActiveIndex(index);
            }}
            onKeyDown={handleTabKeyDown}
          >
            {file.path}
          </button>
        ))}
      </div>
      {active && (
        <div role="tabpanel" id={panelId} aria-labelledby={tabId(activeIndex)}>
          <CodeEditor
            // An editor per file, so that undo never brings one file's text into another.
            key={active.path}
            label={`Code editor, ${active.path}`}
            value={files[active.path] ?? active.content}
            language={content.language}
            disabled={disabled}
            onChange={(text) => {
              setFile(active.path, text);
            }}
            onRun={() => void run()}
          />
        </div>
      )}
      <button
        type="button"
        aria-keyshortcuts="Control+'"
        disabled={disabled || running || !labs}
        onClick={() => void run()}
      >
        Run
      </button>
      <button
        type="button"
        disabled={disabled || !active}
        onClick={() => {
          if (active) setFile(active.path, active.content);
        }}
      >
        Reset file
      </button>
      <p>In the editor, Ctrl+&apos; runs the code, and Escape then Tab moves out.</p>
      <h4>Output</h4>
      <pre aria-live="polite">
        {STREAMS.filter((stream) => output[stream] !== "").map((stream) => (
          <span key={stream}>
            <strong>{stream}:</strong>
            {`\n${output[stream]}`}
            {!output[stream].endsWith("\n") && "\n"}
          </span>
        ))}
      </pre>
      {runProblem !== undefined && <p role="alert">{runProblem}</p>}
      <h4>Tests</h4>
      <ul aria-label="Tests">
        {content.tests
          // A hidden test appears only with a grade, and then only its name and whether it passed.
          .filter((test) => !test.hidden || result !== undefined)
          .map(({ key, name }) => (
            <li key={key}>
              {name}: <TestStatus item={result?.items?.find((item) => item.itemKey === key)} />
            </li>
          ))}
      </ul>
      {maySeeSolution(history) && (
        <details>
          <summary>Reference solution</summary>
          {content.referenceSolution.map((file) => (
            <figure key={file.path}>
              <figcaption>{file.path}</figcaption>
              <pre>
                <code>{file.content}</code>
              </pre>
            </figure>
          ))}
        </details>
      )}
    </section>
  );
}
