// Runtime validation through the in-process sandbox, which runs the real Worker source.
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_RUN_TIMEOUT_MS } from "../../labs/host";
import { createSimulationSession } from "../../labs/simulation";
import { createInProcessSimSandbox, InProcessSimSandbox } from "../../labs/testing";
import validFixture from "./fixtures/simulation_lab.json";
import { simulationLabContentSchema, type SimulationLabContent } from "./schema";
import { runtimeValidateSimulationLab } from "./validate";

const content = simulationLabContentSchema.parse(validFixture);

afterEach(() => {
  vi.useRealTimers();
});

const validate = (change: Partial<SimulationLabContent> = {}) =>
  runtimeValidateSimulationLab({ ...content, ...change }, { createSandbox: createInProcessSimSandbox });

const model = (step: string) => `
  function init() { return { n: 0 }; }
  function step(state) { ${step} }
  function draw() {}
`;
const counting = { moduleSource: model("return { n: state.n + 1 };") };
const task = (key: string, check: string) => ({ key, prompt: "p", weight: 0.5, check });

describe("runtimeValidateSimulationLab", () => {
  it("accepts the valid fixture", async () => {
    await expect(validate()).resolves.toEqual([]);
  });

  it("draws the fixture without error", async () => {
    const context = { clearRect: vi.fn(), fillRect: vi.fn() };
    class Canvas {
      getContext = () => context;
      transferToImageBitmap = () => undefined;
    }
    const createSandbox = () => new InProcessSimSandbox({ OffscreenCanvas: Canvas });
    await expect(runtimeValidateSimulationLab(content, { createSandbox })).resolves.toEqual([]);
    expect(context.fillRect).toHaveBeenCalled();
  });

  it.each([
    ["throws", 'throw new Error("boom");', "The module failed in step at tick 1: Error: boom"],
    [
      "returns a non-object state",
      "return 5;",
      "The module failed in step at tick 1: step returned number, not a state object",
    ],
  ])("rejects a module that %s", async (_name, step, message) => {
    await expect(validate({ moduleSource: model(step) })).resolves.toEqual([{ path: "moduleSource", message }]);
  });

  it("rejects a check that throws within 300 ticks, at that task", async () => {
    const tasks = [task("a", "state.n > 1"), task("b", "state.n === 300 && missing()")];
    await expect(validate({ ...counting, tasks })).resolves.toEqual([
      { path: "tasks.1.check", message: "The check threw at tick 300: ReferenceError: missing is not defined" },
    ]);
  });

  it("does not run a check past tick 300", async () => {
    await expect(validate({ ...counting, tasks: [task("a", "state.n > 300 && missing()")] })).resolves.toEqual([]);
  });

  it("rejects a check that does not compile", async () => {
    await expect(validate({ tasks: [task("a", "state.")] })).resolves.toEqual([
      { path: "tasks.0.check", message: expect.stringMatching(/^The check does not compile: SyntaxError: /) as string },
    ]);
  });

  it("rejects a module that does not finish 300 ticks in time", async () => {
    vi.useFakeTimers();
    const result = runtimeValidateSimulationLab(
      { ...content, moduleSource: model("while (true) {}") },
      { createSandbox: () => new InProcessSimSandbox({}, 100) },
    );
    await vi.advanceTimersByTimeAsync(DEFAULT_RUN_TIMEOUT_MS);
    await expect(result).resolves.toEqual([
      { path: "moduleSource", message: "The simulation did not finish 300 ticks within 5000 ms." },
    ]);
  });
});

describe("the fixture's tasks", () => {
  /** The tasks that complete in a minute of model time with the given damping. */
  async function completed(damping: number) {
    const session = createSimulationSession(createInProcessSimSandbox, {
      moduleSource: content.moduleSource,
      dt: content.dt,
      params: { stiffness: 10, damping },
      checks: content.tasks.map(({ key, check }) => ({ checkId: key, check })),
    });
    const { passed } = await session.step(1800);
    session.dispose();
    return Object.keys(passed);
  }

  it.each([
    ["the initial damping", 1, []],
    ["little damping", 0.1, ["overshoot"]],
    ["much damping", 5, ["settle"]],
  ])("completes the right ones with %s", async (_name, damping, expected) => {
    await expect(completed(damping)).resolves.toEqual(expected);
  });
});
