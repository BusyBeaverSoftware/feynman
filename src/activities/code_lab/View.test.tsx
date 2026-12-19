import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { LabRunRequest, LabRunResult, LabRuntimeHost } from "../../labs/host";
import { stubLabHost } from "../../labs/testing";
import { stubLayout, typeInto, viewOf } from "../core/codeEditorTestUtils";
import type { ActivityViewProps, GradeResult } from "../core/types";
import validFixture from "./fixtures/code_lab.json";
import { codeLabContentSchema, codeLabResponseSchema, type CodeLabContent, type CodeLabResponse } from "./schema";
import { CodeLabView } from "./View";

type Props = ActivityViewProps<CodeLabContent, CodeLabResponse>;

const fixture = codeLabContentSchema.parse(validFixture);
/** The fixture with a second editable file, and a hidden test of each kind whose secrets are easy to search for. */
const content: CodeLabContent = {
  ...fixture,
  files: [...fixture.files, { path: "helpers.js", content: "// helpers\n", editable: true }],
  tests: [
    ...fixture.tests.filter((test) => !test.hidden),
    {
      key: "secret-output",
      name: "Handles input",
      hidden: true,
      weight: 0.2,
      kind: "stdout",
      stdin: "SECRET-STDIN",
      expectedStdout: "SECRET-EXPECTED",
    },
    { key: "secret-code", name: "Handles negatives", hidden: true, weight: 0.1, kind: "assert", code: "SECRET-CODE" },
  ],
};
const starter = (path: string) => content.files.find((file) => file.path === path)?.content ?? "";
const empty: CodeLabResponse = { files: {}, runs: 0 };

const finished: LabRunResult = { stdout: "6\n", stderr: "careful\n", exitOk: true, timedOut: false, durationMs: 1 };

/** A lab host whose run writes one chunk to each stream. */
function fakeLabs(outcome: LabRunResult = finished) {
  const run = vi.fn((request: LabRunRequest) => {
    request.onOutput?.("stdout", outcome.stdout);
    request.onOutput?.("stderr", outcome.stderr);
    return Promise.resolve(outcome);
  });
  const labs: LabRuntimeHost = { ...stubLabHost, run };
  return { labs, run };
}

const graded: GradeResult = {
  rawScore: 0.5,
  score: 0.5,
  outcome: "partial",
  items: [
    { itemKey: "mixed", score: 1, correct: true },
    { itemKey: "empty", score: 0, correct: false },
    { itemKey: "secret-output", score: 1, correct: true },
    { itemKey: "secret-code", score: 0, correct: false },
  ],
  feedback: "2 of 4 tests passed",
  grader: "runtime",
  reviewSeeds: [],
};

beforeAll(stubLayout);

function view(props: Partial<Props> = {}) {
  return <CodeLabView content={content} response={empty} mode="answering" busy={false} onChange={vi.fn()} {...props} />;
}

/** The View holding its own response, as it does inside the card. */
function Stateful({ onChange, ...props }: Partial<Props>) {
  const [response, setResponse] = useState(props.response ?? empty);
  return view({
    ...props,
    response,
    onChange: (next) => {
      setResponse(next);
      onChange?.(next);
    },
  });
}

const editor = (path = "solution.js") => screen.getByRole("textbox", { name: `Code editor, ${path}` });
const text = (path?: string) => viewOf(editor(path)).state.doc.toString();
const button = (name: string) => screen.getByRole("button", { name });
const tab = (name: string) => screen.getByRole("tab", { name });
const output = () => document.querySelector("pre[aria-live='polite']");
const tests = () =>
  within(screen.getByRole("list", { name: "Tests" }))
    .queryAllByRole("listitem")
    .map((item) => item.textContent);

async function clickRun() {
  await act(async () => {
    fireEvent.click(button("Run"));
    await Promise.resolve();
  });
}

describe("CodeLabView", () => {
  it("shows the instructions and a tab for each editable file only", () => {
    render(view());

    expect(screen.getByText(/so that it returns the sum/)).toBeInTheDocument();
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["solution.js", "helpers.js"]);
    expect(tab("solution.js")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel", { name: "solution.js" })).toContainElement(editor());
    expect(text()).toBe(starter("solution.js"));
    expect(screen.queryByRole("textbox", { name: "Code editor, main.js" })).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain("const numbers = stdin");
  });

  it("moves between tabs with the arrow keys, wrapping around", () => {
    render(view());

    fireEvent.keyDown(tab("solution.js"), { key: "ArrowRight" });
    expect(tab("helpers.js")).toHaveFocus();
    expect(tab("helpers.js")).toHaveAttribute("aria-selected", "true");
    expect(tab("solution.js")).toHaveAttribute("tabindex", "-1");
    expect(text("helpers.js")).toBe("// helpers\n");

    fireEvent.keyDown(tab("helpers.js"), { key: "ArrowRight" });
    expect(tab("solution.js")).toHaveFocus();
    fireEvent.keyDown(tab("solution.js"), { key: "ArrowLeft" });
    expect(tab("helpers.js")).toHaveFocus();
  });

  it("reports each edit as a response that parses", () => {
    const onChange = vi.fn();
    render(view({ onChange }));

    typeInto(editor(), "edited");

    expect(onChange).toHaveBeenCalledExactlyOnceWith({ files: { "solution.js": "edited" }, runs: 0 });
    expect(codeLabResponseSchema.safeParse(onChange.mock.calls[0]?.[0]).success).toBe(true);
  });

  it("runs the entry file on Ctrl+' and shows stdout and stderr, labelled", async () => {
    const { labs, run } = fakeLabs();
    const onChange = vi.fn();
    // A response must not be able to replace a file the learner cannot edit.
    render(view({ labs, onChange, response: { files: { "solution.js": "mine", "main.js": "hijack" }, runs: 0 } }));

    await act(async () => {
      // CodeMirror reads keyCode.
      fireEvent.keyDown(editor(), { key: "'", keyCode: 222, ctrlKey: true });
      await Promise.resolve();
    });

    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]?.[0]).toMatchObject({
      runtime: "javascript",
      entry: "main.js",
      files: { "main.js": starter("main.js"), "solution.js": "mine", "helpers.js": "// helpers\n" },
    });
    expect(output()).toHaveTextContent("stdout: 6 stderr: careful");
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("passes sqlSetup to the run", async () => {
    const { labs, run } = fakeLabs();
    render(view({ labs, content: { ...content, language: "sql", sqlSetup: "CREATE TABLE t (n);" } }));

    await clickRun();

    expect(run.mock.calls[0]?.[0]).toMatchObject({ runtime: "sql", setup: "CREATE TABLE t (n);" });
  });

  it("counts one run per Run, and clears the earlier output", async () => {
    const { labs } = fakeLabs();
    const onChange = vi.fn();
    render(<Stateful labs={labs} onChange={onChange} />);

    await clickRun();
    await clickRun();

    expect(onChange.mock.calls).toEqual([[{ files: {}, runs: 1 }], [{ files: {}, runs: 2 }]]);
    expect(output()?.textContent.match(/careful/g)).toHaveLength(1);
  });

  it("streams output while running, allows no second run, and keeps what was typed meanwhile", async () => {
    let finish: (result: LabRunResult) => void = () => undefined;
    const run = vi.fn((request: LabRunRequest) => {
      request.onOutput?.("stdout", "first\n");
      return new Promise<LabRunResult>((resolve) => {
        finish = resolve;
      });
    });
    const onChange = vi.fn();
    render(<Stateful labs={{ ...stubLabHost, run }} onChange={onChange} />);

    await clickRun();
    expect(output()).toHaveTextContent("first");
    expect(button("Run")).toBeDisabled();
    fireEvent.keyDown(editor(), { key: "'", keyCode: 222, ctrlKey: true });
    expect(run).toHaveBeenCalledTimes(1);
    typeInto(editor(), "typed while running");

    await act(async () => {
      finish(finished);
      await Promise.resolve();
    });

    expect(onChange).toHaveBeenLastCalledWith({ files: { "solution.js": "typed while running" }, runs: 1 });
    expect(button("Run")).toBeEnabled();
  });

  it.each<[string, Partial<LabRunResult>, string]>([
    ["timed out", { exitOk: false, timedOut: true, stderr: "" }, "The run timed out."],
    ["failed silently", { exitOk: false, stderr: "", error: "no runtime" }, "The run failed: no runtime"],
  ])("says that a run %s", async (_name, change, message) => {
    render(view({ labs: fakeLabs({ ...finished, ...change }).labs }));

    await clickRun();

    expect(screen.getByRole("alert")).toHaveTextContent(message);
  });

  it("shows a run that cannot happen, and still counts it", async () => {
    const onChange = vi.fn();
    const run = () => Promise.reject(new Error("lab host disposed"));
    render(view({ labs: { ...stubLabHost, run }, onChange }));

    await clickRun();

    expect(screen.getByRole("alert")).toHaveTextContent("The run failed: lab host disposed");
    expect(onChange).toHaveBeenCalledWith({ files: {}, runs: 1 });
    expect(button("Run")).toBeEnabled();
  });

  it("disables Run without a lab host", () => {
    render(view());

    expect(button("Run")).toBeDisabled();
  });

  it("restores only the active tab's starter content on Reset file", () => {
    const onChange = vi.fn();
    render(<Stateful response={{ files: { "solution.js": "a", "helpers.js": "b" }, runs: 3 }} onChange={onChange} />);

    fireEvent.click(tab("helpers.js"));
    fireEvent.click(button("Reset file"));

    expect(onChange).toHaveBeenCalledExactlyOnceWith({
      files: { "solution.js": "a", "helpers.js": "// helpers\n" },
      runs: 3,
    });
    expect(text("helpers.js")).toBe("// helpers\n");
  });

  it.each<[string, Partial<Props>]>([
    ["readonly", { mode: "readonly" }],
    ["busy", { busy: true }],
  ])("disables Run, Reset file and the editor when %s", (_name, props) => {
    const { labs, run } = fakeLabs();
    render(view({ labs, ...props }));

    expect(button("Run")).toBeDisabled();
    expect(button("Reset file")).toBeDisabled();
    expect(editor()).toHaveAttribute("contenteditable", "false");
    fireEvent.keyDown(editor(), { key: "'", keyCode: 222, ctrlKey: true });
    expect(run).not.toHaveBeenCalled();
  });

  it("lists the visible tests as not run before the first grade", () => {
    render(view());

    expect(tests()).toEqual(["Adds only the even numbers: Not run yet", "Returns 0 for an empty list: Not run yet"]);
  });

  it("shows every test's name and outcome once graded", () => {
    render(view({ mode: "graded", result: graded }));

    expect(tests()).toEqual([
      "Adds only the even numbers: Passed",
      "Returns 0 for an empty list: Failed",
      "Handles input: Passed",
      "Handles negatives: Failed",
    ]);
  });

  it.each<Props["mode"]>(["answering", "graded", "review", "readonly"])(
    "keeps the hidden tests' input, output and code out of the page when %s",
    (mode) => {
      render(view({ mode, result: mode === "answering" ? undefined : graded, history: { gradedRawScores: [1] } }));

      expect(document.body.innerHTML).not.toContain("SECRET");
    },
  );

  it.each<[number[], boolean]>([
    [[], false],
    [[0.5, 0.2], false],
    [[1], true],
    [[0, 0, 0], true],
  ])("with earlier scores %j, shows the reference solution: %s", (gradedRawScores, shown) => {
    render(view({ history: { gradedRawScores } }));

    expect(screen.queryByText("Reference solution") !== null).toBe(shown);
    expect(document.body.textContent.includes("numbers.filter")).toBe(shown);
  });
});
