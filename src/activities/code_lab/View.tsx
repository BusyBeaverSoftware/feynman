// The answer area of a code lab: a tab and editor per editable file, Run and its output, the tests and, once earned,
// the reference solution (spec: Scope & Budget » Activity: code lab). Run does not run the tests; Check does.
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { Markdown } from "../../lesson/Markdown";
import { CodeEditor } from "../core/CodeEditor";
import type { ActivityViewProps } from "../core/types";
import { submittedFiles } from "./grade";
import { filesByPath, type CodeLabContent, type CodeLabResponse } from "./schema";

/** The reference solution is shown after a passing attempt, or after this many attempts. */
const ATTEMPTS_BEFORE_SOLUTION = 3;
const PASSING_RAW_SCORE = 0.999;

type Props = ActivityViewProps<CodeLabContent, CodeLabResponse>;
interface Output {
  stdout: string;
  stderr: string;
}
const NO_OUTPUT: Output = { stdout: "", stderr: "" };

export function CodeLabView(props: Props) {
  const { content, response, mode, result, busy, labs, history } = props;
  const disabled = busy || mode !== "answering";
  const files = submittedFiles(content, response);
  const editable = files.filter((file) => file.editable);

  const id = useId();
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const [active, setActive] = useState(0);

  const [output, setOutput] = useState<Output>();
  const [failure, setFailure] = useState<string>();
  const [running, setRunning] = useState(false);
  const inFlight = useRef(false); // `running` is stale until the next render
  // A run answers later, so it reads the props of that moment: the learner may have typed since.
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });

  async function run() {
    if (disabled || !labs || inFlight.current) return;
    inFlight.current = true;
    setRunning(true);
    setOutput(NO_OUTPUT);
    setFailure(undefined);
    try {
      const ran = await labs.run({
        runtime: content.language,
        files: filesByPath(files),
        setup: content.sqlSetup,
        entry: content.entry,
        onOutput: (stream, chunk) => {
          setOutput((previous = NO_OUTPUT) => ({ ...previous, [stream]: previous[stream] + chunk }));
        },
      });
      // An error the code threw is already in stderr.
      if (ran.timedOut) setFailure("The run timed out.");
      else if (!ran.exitOk && ran.stderr === "") setFailure(`The run failed: ${ran.error ?? "unknown error"}`);
    } catch (error) {
      setFailure(`The run failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      inFlight.current = false;
      setRunning(false);
      const now = latest.current;
      if (now.mode === "answering" && !now.busy) now.onChange({ ...now.response, runs: now.response.runs + 1 });
    }
  }

  function setFile(path: string, text: string) {
    props.onChange({ ...response, files: { ...response.files, [path]: text } });
  }

  function resetFile() {
    const path = editable[active]?.path;
    const starter = content.files.find((file) => file.path === path);
    if (starter) setFile(starter.path, starter.content);
  }

  function handleTabKeyDown(event: KeyboardEvent) {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const next = (active + step + editable.length) % editable.length;
    setActive(next);
    tabs.current[next]?.focus();
  }

  // Only a test's name and outcome are ever shown, so a hidden test gives nothing away.
  const graded = mode !== "answering" && result !== undefined;
  const listedTests = content.tests.filter((test) => graded || !test.hidden);

  const scores = history?.gradedRawScores ?? [];
  const showSolution = scores.length >= ATTEMPTS_BEFORE_SOLUTION || scores.some((score) => score >= PASSING_RAW_SCORE);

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
            id={`${id}-tab-${String(index)}`}
            aria-controls={`${id}-panel-${String(index)}`}
            aria-selected={index === active}
            tabIndex={index === active ? 0 : -1}
            style={index === active ? { fontWeight: 700, textDecoration: "underline" } : undefined}
            onClick={() => {
              setActive(index);
            }}
            onKeyDown={handleTabKeyDown}
          >
            {file.path}
          </button>
        ))}
      </div>
      {/* Every editor stays mounted, so each file keeps its own undo history. */}
      {editable.map((file, index) => (
        <div
          key={file.path}
          role="tabpanel"
          id={`${id}-panel-${String(index)}`}
          aria-labelledby={`${id}-tab-${String(index)}`}
          hidden={index !== active}
        >
          <CodeEditor
            label={`Code editor, ${file.path}`}
            value={file.content}
            language={content.language}
            disabled={disabled}
            onChange={(text) => {
              setFile(file.path, text);
            }}
            onRun={() => void run()}
          />
        </div>
      ))}
      <button
        type="button"
        aria-keyshortcuts="Control+'"
        disabled={disabled || running || !labs}
        onClick={() => void run()}
      >
        Run
      </button>
      <button type="button" disabled={disabled} onClick={resetFile}>
        Reset file
      </button>
      <h4>Output</h4>
      {/* Always present: a live region added together with its text is not announced. */}
      <pre aria-live="polite" style={{ whiteSpace: "pre-wrap" }}>
        {(["stdout", "stderr"] as const).map((stream) =>
          output?.[stream] ? (
            <span key={stream} style={{ display: "block" }}>
              <strong>{stream}:</strong>
              {`\n${output[stream]}`}
            </span>
          ) : null,
        )}
      </pre>
      {failure !== undefined && <p role="alert">{failure}</p>}
      <h4>Tests</h4>
      <ul aria-label="Tests">
        {listedTests.map(({ key, name }) => {
          const item = result?.items?.find((candidate) => candidate.itemKey === key);
          return (
            <li key={key}>
              {name}: <strong>{item ? (item.correct ? "Passed" : "Failed") : "Not run yet"}</strong>
            </li>
          );
        })}
      </ul>
      {showSolution && (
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
