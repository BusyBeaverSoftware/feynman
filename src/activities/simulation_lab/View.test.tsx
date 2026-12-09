// The view against a FakeSandbox the test answers by hand: it records what is posted, and nothing runs the module.
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SandboxContext } from "../../labs/SandboxContext";
import { SIM_STEP_TIMEOUT_MS } from "../../labs/simulation";
import { FakeSandbox, stubLabHost } from "../../labs/testing";
import { ActivityCard } from "../core/ActivityCard";
import type { ActivityViewProps, GradeContext } from "../core/types";
import { definePlugin } from "../registry";
import validFixture from "./fixtures/simulation_lab.json";
import { simulationLabPlugin } from "./index";
import { simulationLabContentSchema, simulationLabResponseSchema, type SimulationLabResponse } from "./schema";
import { SimulationLabView } from "./View";

const content = simulationLabContentSchema.parse(validFixture);
const initialParams = { stiffness: 10, damping: 1 };

type Props = Partial<ActivityViewProps<typeof content, SimulationLabResponse>>;

let sandboxes: FakeSandbox[] = [];
const createSandbox = () => {
  const sandbox = new FakeSandbox();
  sandbox.bootReady();
  sandboxes.push(sandbox);
  return sandbox;
};

beforeEach(() => {
  sandboxes = [];
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Lets the session post what it has queued, and the view take what has arrived. */
const advance = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

function sandbox(): FakeSandbox {
  const latest = sandboxes.at(-1);
  if (!latest) throw new Error("no sandbox was created");
  return latest;
}
const posted = (t: string) => sandbox().posted.filter((msg) => msg.t === t);
const lastParams = () => {
  const msg = posted("sim-set").at(-1);
  return msg?.t === "sim-set" ? msg.params : undefined;
};

/** Answers the step in flight, as the Worker would. */
async function answer(passed: Record<string, number> = {}, frame?: unknown) {
  const results = Object.entries(passed).map(([checkId, atTick]) => ({ checkId, passed: true, atTick }));
  act(() => {
    sandbox().emit({ t: "sim-check-done", results });
    sandbox().emit({ t: "sim-frame", state: {}, tick: 1, time: 0.033, frame });
  });
  await advance();
}

/** The view holding its own response, as ActivityCard does. */
function Held({ onChange, response: first, ...props }: Props) {
  const [response, setResponse] = useState(first ?? simulationLabPlugin.initialResponse(content));
  return (
    <SimulationLabView
      content={content}
      mode="answering"
      busy={false}
      {...props}
      response={response}
      onChange={(next) => {
        onChange?.(next);
        setResponse(next);
      }}
    />
  );
}

const view = (props: Props) => (
  <SandboxContext.Provider value={createSandbox}>
    <Held {...props} />
  </SandboxContext.Provider>
);

/** Renders the view and answers its first step, which draws the initial picture. */
async function renderView(props: Props = {}) {
  const rendered = render(view(props));
  await advance();
  await answer();
  const update = (next: Props) => {
    rendered.rerender(view(next));
  };
  return { ...rendered, update };
}

const slider = (name: string) => screen.getByRole<HTMLInputElement>("slider", { name });
const button = (name: string) => screen.getByRole("button", { name });
const region = () => screen.getByRole("region", { name: "Simulation lab" });
const observation = () => screen.getByRole("textbox", { name: "What did more damping change, and why?" });
const tasks = () => within(screen.getByRole("list", { name: "Tasks" })).getAllByRole("listitem");
const press = async (key: string, target: Element = button("Reset"), modifiers: object = {}) => {
  fireEvent.keyDown(target, { key, ...modifiers });
  await advance();
};

describe("SimulationLabView", () => {
  it("loads the module with the initial params and checks, and asks for the first picture", async () => {
    await renderView();
    expect(sandbox().posted).toEqual([
      { t: "load", runtime: "simulation", files: { "model.js": content.moduleSource }, setup: '{"dt":0.033}' },
      { t: "sim-set", params: initialParams },
      { t: "sim-check", checks: content.tasks.map(({ key, check }) => ({ checkId: key, check })) },
      { t: "sim-step", ticks: 0 },
    ]);
    expect(screen.getByRole("img", { name: "Picture of the simulation" })).toHaveAttribute("width", "640");
    expect(screen.getByText("10 N/m")).toBeInTheDocument();
  });

  it.each([
    ["ArrowRight", 11],
    ["ArrowUp", 11],
    ["ArrowLeft", 9],
    ["ArrowDown", 9],
    ["PageUp", 20],
    ["PageDown", 1], // 10 − 10 steps clamps at the minimum
    ["Home", 1],
    ["End", 50],
  ])("moves a slider with %s", async (key, value) => {
    await renderView();
    await press(key, slider("Stiffness"));
    expect(slider("Stiffness")).toHaveValue(String(value));
    expect(slider("Stiffness")).toHaveAttribute("aria-valuetext", `${String(value)} N/m`);
    expect(lastParams()).toEqual({ ...initialParams, stiffness: value });
    expect(posted("sim-set")).toHaveLength(2);
  });

  it("moves by a fractional step without float noise, and by ten steps with PageUp", async () => {
    await renderView();
    await press("ArrowRight", slider("Damping"));
    await press("ArrowRight", slider("Damping"));
    await press("ArrowRight", slider("Damping"));
    expect(lastParams()).toEqual({ ...initialParams, damping: 1.3 });
    await press("PageUp", slider("Damping"));
    expect(lastParams()).toEqual({ ...initialParams, damping: 2.3 });
    expect(screen.getByText("2.3 kg/s")).toBeInTheDocument();
  });

  it("posts nothing for a key that would pass a bound, or for a modified key", async () => {
    await renderView();
    await press("End", slider("Stiffness"));
    await press("ArrowRight", slider("Stiffness"));
    await press("PageUp", slider("Stiffness"));
    await press("ArrowLeft", slider("Stiffness"), { ctrlKey: true });
    expect(slider("Stiffness")).toHaveValue("50");
    expect(posted("sim-set")).toHaveLength(2);
  });

  it("posts a value set with the pointer", async () => {
    await renderView();
    fireEvent.change(slider("Stiffness"), { target: { value: "30" } });
    await advance();
    expect(lastParams()).toEqual({ ...initialParams, stiffness: 30 });
  });

  it("steps while playing, one step at a time and at most 5 ticks each", async () => {
    await renderView();
    fireEvent.click(button("Play"));
    await advance(66);
    expect(posted("sim-step").slice(1)).toEqual([{ t: "sim-step", ticks: 1 }]);
    await advance(1000);
    expect(posted("sim-step")).toHaveLength(2); // the first is still in flight
    await answer();
    await advance(33);
    expect(posted("sim-step").at(-1)).toEqual({ t: "sim-step", ticks: 5 });

    await answer();
    fireEvent.click(button("Pause"));
    await advance(1000);
    expect(posted("sim-step")).toHaveLength(3);
  });

  it("runs at about 30 ticks a second", async () => {
    await renderView();
    fireEvent.click(button("Play"));
    for (let i = 0; i < 100; i += 1) {
      await advance(10);
      await answer();
    }
    const ticks = posted("sim-step").reduce((sum, msg) => sum + (msg.t === "sim-step" ? msg.ticks : 0), 0);
    expect(ticks).toBeGreaterThanOrEqual(28);
    expect(ticks).toBeLessThanOrEqual(30);
  });

  it("ticks a task off the first time it passes, with the params of that step", async () => {
    const onChange = vi.fn<(next: SimulationLabResponse) => void>();
    await renderView({ onChange });
    await press("ArrowRight", slider("Stiffness"));
    fireEvent.click(button("Play"));
    await advance(66);
    await press("ArrowRight", slider("Stiffness")); // after the step was asked for
    await answer({ overshoot: 7 });

    const completedTasks = { overshoot: { atTick: 7, params: { ...initialParams, stiffness: 11 } } };
    expect(onChange).toHaveBeenCalledWith({ completedTasks });
    expect(simulationLabResponseSchema.safeParse(onChange.mock.calls[0]?.[0]).success).toBe(true);
    expect(tasks()[0]).toHaveTextContent("✓");
    expect(tasks()[0]).toHaveTextContent("Done");
    expect(tasks()[1]).toHaveTextContent("Not done");
    expect(screen.getByRole("list", { name: "Tasks" })).toHaveAttribute("aria-live", "polite");

    await advance(33);
    await answer({ overshoot: 7 });
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("ignores a check it did not send, and a tick the response cannot hold", async () => {
    const onChange = vi.fn();
    await renderView({ onChange });
    fireEvent.click(button("Play"));
    await advance(66);
    await answer({ made_up: 1, overshoot: 1.5, settle: -1 });
    expect(onChange).not.toHaveBeenCalled();
  });

  it.each<Props>([{ busy: true }, { mode: "graded" }, { mode: "review" }, { mode: "readonly" }])(
    "does not change the response with %j",
    async (props) => {
      const onChange = vi.fn();
      const { update } = await renderView({ onChange });
      fireEvent.click(button("Play"));
      await advance(66);
      update({ onChange, ...props });
      await answer({ overshoot: 2 });
      expect(onChange).not.toHaveBeenCalled();
    },
  );

  it.each<Props>([{ busy: true }, { mode: "graded" }, { mode: "review" }, { mode: "readonly" }])(
    "disables its controls and shortcuts with %j",
    async (props) => {
      await renderView(props);
      for (const control of [slider("Stiffness"), slider("Damping"), observation()]) expect(control).toBeDisabled();
      expect(button("Play")).toBeDisabled();
      expect(button("Reset")).toBeDisabled();

      const before = sandbox().posted.length;
      await press("p", region());
      await press("r", region());
      await advance(200);
      expect(sandbox().posted).toHaveLength(before);
    },
  );

  it("stops playing when grading starts, and stays paused afterwards", async () => {
    const { update } = await renderView();
    fireEvent.click(button("Play"));
    update({ busy: true });
    update({ busy: false });
    await advance(200);
    expect(button("Play")).toBeEnabled();
    expect(posted("sim-step")).toHaveLength(1);
  });

  it("toggles Play with P and resets with R, keeping the sliders and the ticked tasks", async () => {
    await renderView({
      response: { completedTasks: { overshoot: { atTick: 3, params: initialParams } } },
    });
    await press("p");
    expect(button("Pause")).toBeInTheDocument();
    await press("P", slider("Stiffness"));
    expect(button("Play")).toBeInTheDocument();

    await press("ArrowRight", slider("Stiffness"));
    expect(posted("load")).toHaveLength(1);
    await press("r");
    expect(posted("load")).toHaveLength(2);
    expect(lastParams()).toEqual({ ...initialParams, stiffness: 11 });
    expect(posted("sim-step").at(-1)).toEqual({ t: "sim-step", ticks: 0 });
    expect(tasks()[0]).toHaveTextContent("✓");
  });

  it("drops the answer to a step that Reset interrupted", async () => {
    const onChange = vi.fn();
    await renderView({ onChange });
    fireEvent.click(button("Play"));
    await advance(66);
    const interrupted = sandbox();
    fireEvent.click(button("Reset"));
    await advance();
    expect(interrupted.destroyed).toBe(true);
    expect(sandboxes).toHaveLength(2);

    await answer();
    await advance(66);
    expect(posted("sim-step")).toHaveLength(2); // the new sandbox's first picture, then the loop again
    expect(onChange).not.toHaveBeenCalled();
  });

  it.each([
    ["typed in the observation", observation, {}],
    ["with Ctrl", () => button("Reset"), { ctrlKey: true }],
    ["with Alt", () => button("Reset"), { altKey: true }],
    ["with Meta", () => button("Reset"), { metaKey: true }],
    ["outside the lab", () => document.body, {}],
  ])("ignores P and R %s", async (_name, target, modifiers) => {
    await renderView();
    await press("p", target(), modifiers);
    await press("r", target(), modifiers);
    expect(button("Play")).toBeInTheDocument();
    expect(posted("load")).toHaveLength(1);
  });

  it("reports the observation", async () => {
    const onChange = vi.fn();
    await renderView({ onChange });
    fireEvent.change(observation(), { target: { value: "It settles sooner." } });
    expect(onChange).toHaveBeenCalledWith({ completedTasks: {}, observation: "It settles sooner." });
    expect(observation()).toHaveValue("It settles sooner.");
  });

  it("shows no textarea for a lab without an observation prompt", async () => {
    await renderView({ content: { ...content, observationPrompt: undefined } });
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("works without a picture, and says there is none", async () => {
    await renderView();
    expect(screen.getByText("Drawing isn't available here")).toBeInTheDocument();
    await press("ArrowRight", slider("Stiffness"));
    expect(lastParams()).toEqual({ ...initialParams, stiffness: 11 });
    fireEvent.click(button("Play"));
    await advance(66);
    await answer({ settle: 40 });
    expect(tasks()[1]).toHaveTextContent("✓");
  });

  it("paints a frame over a cleared canvas, and closes it", async () => {
    const close = vi.fn();
    class FakeBitmap {
      readonly close = close;
    }
    vi.stubGlobal("ImageBitmap", FakeBitmap);
    const context = { clearRect: vi.fn(), drawImage: vi.fn() };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as unknown as RenderingContext);

    render(view({}));
    await advance();
    const frame = new FakeBitmap();
    await answer({}, frame);

    expect(context.clearRect).toHaveBeenCalledWith(0, 0, 640, 400);
    expect(context.drawImage).toHaveBeenCalledWith(frame, 0, 0);
    expect(close).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Drawing isn't available here")).not.toBeInTheDocument();
  });

  it("shows why the module failed, and starts again with Reset", async () => {
    render(view({}));
    await advance();
    act(() => {
      sandbox().emit({ t: "sim-error", phase: "init", message: "TypeError: nope", tick: 0 });
    });
    await advance();
    expect(screen.getByRole("alert")).toHaveTextContent("The simulation failed: TypeError: nope");
    expect(button("Play")).toBeDisabled();
    await press("p");
    expect(button("Play")).toBeInTheDocument();

    fireEvent.click(button("Reset"));
    await advance();
    await answer();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(button("Play")).toBeEnabled();
    expect(posted("load")).toHaveLength(2);
  });

  it("says that a simulation that does not answer has stopped, and replaces its sandbox", async () => {
    await renderView();
    fireEvent.click(button("Play"));
    await advance(66 + SIM_STEP_TIMEOUT_MS);
    expect(screen.getByRole("alert")).toHaveTextContent("The simulation stopped responding.");
    expect(sandbox().destroyed).toBe(true);
    await press("r");
    expect(sandboxes).toHaveLength(2);
    expect(sandbox().destroyed).toBe(false);
  });

  it("disposes the session on unmount", async () => {
    const { unmount } = await renderView();
    fireEvent.click(button("Play"));
    await advance(66);
    unmount();
    await advance(SIM_STEP_TIMEOUT_MS);
    expect(sandboxes).toHaveLength(1);
    expect(sandbox().destroyed).toBe(true);
  });
});

describe("SimulationLabView in an ActivityCard", () => {
  const gradeContext: GradeContext = {
    aiGrade: () => Promise.reject(new Error("no AI in tests")),
    labs: stubLabHost,
    online: false,
  };

  it("keeps one session through a graded attempt, and starts afresh on Try again", async () => {
    const onAttempt = vi.fn();
    render(
      <SandboxContext.Provider value={createSandbox}>
        <ActivityCard
          activityId="activity-1"
          content={content}
          priorAttemptCount={0}
          gradeContext={gradeContext}
          askConfidence={false}
          onAttempt={onAttempt}
          resolvePlugin={() => definePlugin(simulationLabPlugin)}
        />
      </SandboxContext.Provider>,
    );
    await advance();
    await answer();
    expect(button("Check")).toBeDisabled();

    fireEvent.click(button("Play"));
    await advance(66);
    await answer({ overshoot: 2 });
    await press("Enter", slider("Stiffness"), { ctrlKey: true });
    expect(onAttempt).toHaveBeenCalledTimes(1);
    expect(onAttempt.mock.calls[0]?.[0]).toMatchObject({
      response: { completedTasks: { overshoot: { atTick: 2, params: initialParams } } },
    });
    expect(sandboxes).toHaveLength(1);
    expect(posted("load")).toHaveLength(1);

    fireEvent.click(button("Try again"));
    await advance();
    expect(posted("load")).toHaveLength(2);
    expect(tasks()[0]).toHaveTextContent("Not done");
    expect(button("Play")).toBeEnabled();
  });
});

describe("simulationLabPlugin.canSubmit", () => {
  const done = { overshoot: { atTick: 1, params: initialParams } };

  it.each<[string, SimulationLabResponse, boolean]>([
    ["nothing", { completedTasks: {} }, false],
    ["a blank observation", { completedTasks: {}, observation: "  " }, false],
    ["an observation", { completedTasks: {}, observation: "It settles." }, true],
    ["a completed task", { completedTasks: done }, true],
  ])("with %s is %s", (_name, response, expected) => {
    expect(simulationLabPlugin.canSubmit(content, response)).toBe(expected);
  });
});
