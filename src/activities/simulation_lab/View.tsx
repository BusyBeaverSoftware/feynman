// The answer area of a simulation lab: the picture, its sliders, Play/Pause and Reset, the live task list and the
// observation (spec: Scope & Budget » Activity: simulation lab). The module itself only ever runs in the sandbox.
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { InlineMarkdown, Markdown } from "../../lesson/Markdown";
import { SandboxContext } from "../../labs/SandboxContext";
import { createSimulationSession, type SimStepResult, type SimulationSession } from "../../labs/simulation";
import type { ActivityViewProps } from "../core/types";
import { ParamSlider } from "./ParamSlider";
import type { SimulationLabContent, SimulationLabResponse } from "./schema";

const WIDTH = 640;
const HEIGHT = 400;
const TICK_MS = 1000 / 30;
/** How often the play loop looks for ticks it owes. */
const LOOP_MS = 33;
/** The most ticks one step catches up on; a slower machine runs the simulation slower instead. */
const MAX_TICKS_PER_STEP = 5;

type Props = ActivityViewProps<SimulationLabContent, SimulationLabResponse>;

export function SimulationLabView(props: Props) {
  const { content, response, mode, busy } = props;
  const disabled = busy || mode !== "answering";
  const createSandbox = useContext(SandboxContext);
  // The card parses the content anew on every render; the session must outlive that.
  const [lab] = useState(content);
  const [params, setParams] = useState(() => Object.fromEntries(lab.params.map((p) => [p.key, p.initial])));
  const [playing, setPlaying] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [noPicture, setNoPicture] = useState(false);

  const canvas = useRef<HTMLCanvasElement>(null);
  const session = useRef<SimulationSession>();
  const paramsNow = useRef(params);
  const stepping = useRef(false);
  const run = useRef(0); // changes on every restart, so that an answer to an earlier one is dropped
  const previousMode = useRef(mode);
  // A step answers later, so it reads the props of that moment.
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });

  /** Adds the tasks that have passed for the first time to the response. */
  const record = useCallback(
    (passed: SimStepResult["passed"], usedParams: Record<string, number>) => {
      const current = latest.current;
      if (current.mode !== "answering" || current.busy) return;
      const completedTasks = { ...current.response.completedTasks };
      let added = false;
      for (const { key } of lab.tasks) {
        const atTick = Object.hasOwn(passed, key) ? passed[key] : undefined;
        // The sandbox is untrusted, and the response schema takes only a whole tick.
        if (atTick === undefined || !Number.isSafeInteger(atTick) || atTick < 0) continue;
        if (Object.hasOwn(completedTasks, key)) continue;
        completedTasks[key] = { atTick, params: usedParams };
        added = true;
      }
      if (added) current.onChange({ ...current.response, completedTasks });
    },
    [lab],
  );

  const step = useCallback(
    (ticks: number) => {
      const asked = run.current;
      const usedParams = paramsNow.current;
      stepping.current = true;
      session.current?.step(ticks).then(
        ({ frame, passed, error }) => {
          if (asked !== run.current) {
            frame?.close();
            return;
          }
          stepping.current = false;
          if (frame) {
            const context = canvas.current?.getContext("2d");
            context?.clearRect(0, 0, WIDTH, HEIGHT);
            context?.drawImage(frame, 0, 0);
            frame.close();
          }
          if (error === undefined) {
            setNoPicture(!frame);
          } else {
            setFailure(error);
            setPlaying(false);
          }
          record(passed, usedParams); // what held before a failure still counts
        },
        () => undefined, // only a disposed session rejects
      );
    },
    [record],
  );

  useEffect(() => {
    const opened = createSimulationSession(createSandbox, {
      moduleSource: lab.moduleSource,
      dt: lab.dt,
      params: paramsNow.current,
      checks: lab.tasks.map(({ key, check }) => ({ checkId: key, check })),
    });
    session.current = opened;
    step(0); // draws the first picture, and shows a module that cannot start
    return () => {
      run.current += 1;
      session.current = undefined;
      opened.dispose();
    };
  }, [createSandbox, lab, step]);

  const restart = useCallback(() => {
    run.current += 1;
    session.current?.reset();
    setFailure(undefined);
    step(0);
  }, [step]);

  // "Try again" starts a new attempt: the tasks the last one passed must not tick themselves off again.
  useEffect(() => {
    if (mode === "answering" && previousMode.current !== "answering") restart();
    previousMode.current = mode;
  }, [mode, restart]);

  // Grading pauses the simulation, so that it is not still running after "Try again".
  if (disabled && playing) setPlaying(false);

  useEffect(() => {
    if (!playing) return;
    let steppedTo = performance.now();
    const loop = setInterval(() => {
      if (stepping.current) return;
      const now = performance.now();
      const owed = Math.floor((now - steppedTo) / TICK_MS);
      if (owed < 1) return;
      // The part of a tick left over is kept; ticks over the cap are dropped.
      steppedTo = owed > MAX_TICKS_PER_STEP ? now : steppedTo + owed * TICK_MS;
      step(Math.min(owed, MAX_TICKS_PER_STEP));
    }, LOOP_MS);
    return () => {
      clearInterval(loop);
    };
  }, [playing, step]);

  function setParam(key: string, value: number) {
    const next = { ...paramsNow.current, [key]: value };
    paramsNow.current = next;
    setParams(next);
    session.current?.setParams(next);
  }

  function togglePlay() {
    setPlaying((was) => !was);
  }

  function handleKeyDown(event: KeyboardEvent) {
    // Modified keys are left to bubble: the card submits on Ctrl+Enter.
    if (disabled || event.ctrlKey || event.altKey || event.metaKey) return;
    const { target } = event;
    if (target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && target.type === "text")) return;

    const key = event.key.toLowerCase();
    if (key === "p" && failure === undefined) togglePlay();
    else if (key === "r") restart();
    else return;
    event.preventDefault();
  }

  return (
    // The section only catches the shortcuts bubbling up from the controls inside it.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <section aria-label="Simulation lab" onKeyDown={handleKeyDown}>
      <Markdown text={lab.intro} />
      <canvas
        ref={canvas}
        role="img"
        aria-label="Picture of the simulation"
        width={WIDTH}
        height={HEIGHT}
        style={{ maxWidth: "100%", height: "auto" }}
      />
      {noPicture && <p>Drawing isn&apos;t available here</p>}
      {failure !== undefined && (
        <p role="alert">
          {failure === "timeout" ? "The simulation stopped responding." : `The simulation failed: ${failure}`}
        </p>
      )}
      {lab.params.map((param) => (
        <ParamSlider
          key={param.key}
          param={param}
          value={params[param.key] ?? param.initial}
          disabled={disabled}
          onChange={(value) => {
            setParam(param.key, value);
          }}
        />
      ))}
      <button type="button" aria-keyshortcuts="P" disabled={disabled || failure !== undefined} onClick={togglePlay}>
        {playing ? "Pause" : "Play"}
      </button>
      <button type="button" aria-keyshortcuts="R" disabled={disabled} onClick={restart}>
        Reset
      </button>
      <p>P plays or pauses; R resets.</p>
      <ul aria-label="Tasks" aria-live="polite">
        {lab.tasks.map(({ key, prompt }) => {
          const done = Object.hasOwn(response.completedTasks, key);
          return (
            <li key={key}>
              <span aria-hidden="true">{done ? "✓" : "○"}</span> <InlineMarkdown text={prompt} />{" "}
              <strong>{done ? "Done" : "Not done"}</strong>
            </li>
          );
        })}
      </ul>
      {lab.observationPrompt !== undefined && (
        <label style={{ display: "flex", flexDirection: "column" }}>
          <InlineMarkdown text={lab.observationPrompt} />
          <textarea
            rows={4}
            value={response.observation ?? ""}
            disabled={disabled}
            onChange={(event) => {
              props.onChange({ ...response, observation: event.target.value });
            }}
          />
        </label>
      )}
    </section>
  );
}
