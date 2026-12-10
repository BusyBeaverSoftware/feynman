// The view against a hand-written lab host: nothing runs the code.
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { LabRunResult, LabRuntimeHost } from "../../labs/host";
import { stubLabHost } from "../../labs/testing";
import { stubLayout, typeInto, viewOf } from "../core/codeEditorTestUtils";
import type { ActivityViewProps, GradeResult } from "../core/types";
import validFixture from "./fixtures/code_lab.json";
import { codeLabContentSchema, codeLabResponseSchema, type CodeLabContent, type CodeLabResponse } from "./schema";
import { CodeLabView } from "./View";

beforeAll(stubLayout);

const fixture = codeLabContentSchema.parse(validFixture);
const [main, solution] = fixture.files as [CodeLabContent["files"][number], CodeLabContent["files"][number]];
const helpers = { path: "helpers.js", content: "// helpers\n", editable: true };

/** The fixture with a second editable file, and hidden tests whose secrets are easy to search for. */
const content: CodeLabContent = {
  ...fixture,
  files: [main, solution, helpers],
  tests: [
    ...fixture.tests.filter((test) => !test.hidden),
    {
      key: "from-input",
      name: "Sums numbers read from input",
      hidden: true,
      weight: 0.2,
      kind: "stdout",
      stdin: "SECRET-STDIN",
      expectedStdout: "SECRET-EXPECTED",
    },
    { key: "large", name: "Copes with a long list", hidden: true, weight: 0.1, kind: "assert", code: "SECRET-CODE" },
  ],
};

const starter: CodeLabResponse = { files: { "solution.js": solution.content, "helpers.js": helpers.content }, runs: 0 };

const graded: GradeResult = {
  rawScore: 0.7,
  score: 0.7,
  outcome: "partial",
  items: [
    { itemKey: "mixed", score: 1, correct: true },
    { itemKey: "empty", score: 0, correct: false },
    { itemKey: "from-input", score: 1, correct: true },
    { itemKey: "large", score: 0, correct: false },
  ],
  feedback: "2 of 4 tests passed",
  grader: "runtime",
  reviewSeeds: [],
};

const finished: LabRunResult = { stdout: "", stderr: "", exitOk: true, timedOut: false, durationMs: 1 };

/** A lab host whose `run` writes one chunk to each stream. */
function fakeLabs() {
  const run = vi.fn<LabRuntimeHost["run"]>(({ onOutput }) => {
    onOutput?.("stdout", "six\n");
    onOutput?.("stderr", "careful\n");
    return Promise.resolve(finished);
  });
  return { labs: { ...stubLabHost, run }, run };
}

type Props = Partial<ActivityViewProps<CodeLabContent, CodeLabResponse>>;

/** The view holding its own response, as ActivityCard does. */
function Held({ onChange, response: first, ...props }: Props) {
  const [response, setResponse] = useState(first ?? starter);
  return (
    <CodeLabView
      content={content}
      mode="answering"
      busy={false}
      {...props}
      response={response}
      onChange={(next) => {
        onChange?.(codeLabResponseSchema.parse(next));
        setResponse(next);
      }}
    />
  );
}

const editor = (path = "solution.js") => screen.getByRole("textbox", { name: `Code editor, ${path}` });
const text = (path?: string) => viewOf(editor(path)).state.doc.toString();
const tab = (name: string) => screen.getByRole("tab", { name });
const button = (name: string) => screen.getByRole("button", { name });
const outputPane = () => document.querySelector('pre[aria-live="polite"]');
const testRows = () =>
  within(screen.getByRole("list", { name: "Tests" }))
    .getAllByRole("listitem")
    .map((item) => item.textContent.replace(/\s+/g, " "));

async function ctrlQuote(path?: string) {
  await act(async () => {
    // CodeMirror reads keyCode.
    fireEvent.keyDown(editor(path), { key: "'", keyCode: 222, ctrlKey: true });
    await Promise.resolve();
  });
}

async function clickRun() {
  await act(async () => {
    fireEvent.click(button("Run"));
    await Promise.resolve();
  });
}

describe("CodeLabView", () => {
  it("shows the instructions and a tab for each editable file only", () => {
    render(<Held />);

    expect(screen.getByText("sumEvens(numbers)")).toBeInTheDocument();
    expect(screen.getAllByRole("tab").map((item) => item.textContent)).toEqual(["solution.js", "helpers.js"]);
    expect(tab("solution.js")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel", { name: "solution.js" })).toContainElement(editor());
    expect(text()).toBe(solution.content);
    expect(document.body).not.toHaveTextContent("const numbers = stdin");
  });

  it("moves between the tabs with the arrow keys, wrapping at either end", () => {
    render(<Held />);
    expect(tab("helpers.js")).toHaveAttribute("tabindex", "-1");

    fireEvent.keyDown(tab("solution.js"), { key: "ArrowRight" });
    expect(tab("helpers.js")).toHaveAttribute("aria-selected", "true");
    expect(tab("helpers.js")).toHaveAttribute("tabindex", "0");
    expect(tab("helpers.js")).toHaveFocus();
    expect(text("helpers.js")).toBe(helpers.content);

    fireEvent.keyDown(tab("helpers.js"), { key: "ArrowRight" });
    expect(tab("solution.js")).toHaveFocus();
    fireEvent.keyDown(tab("solution.js"), { key: "ArrowLeft" });
    expect(tab("helpers.js")).toHaveFocus();

    fireEvent.click(tab("solution.js"));
    expect(text()).toBe(solution.content);
  });

  it("runs the entry file on Ctrl+' in the editor and shows both streams, labelled", async () => {
    const { labs, run } = fakeLabs();
    const onChange = vi.fn();
    render(<Held labs={labs} onChange={onChange} />);
    typeInto(editor(), "edited");

    await ctrlQuote();

    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]?.[0]).toMatchObject({
      runtime: "javascript",
      entry: "main.js",
      files: { "main.js": main.content, "solution.js": "edited", "helpers.js": helpers.content },
    });
    expect(outputPane()?.textContent).toBe("stdout:\nsix\nstderr:\ncareful\n");
    expect(onChange).toHaveBeenLastCalledWith({ files: { ...starter.files, "solution.js": "edited" }, runs: 1 });
  });

  it("counts each Run, and shows only the latest output", async () => {
    const { labs } = fakeLabs();
    const onChange = vi.fn();
    render(<Held labs={labs} onChange={onChange} />);

    await clickRun();
    await clickRun();

    expect(onChange.mock.calls.map(([next]) => (next as CodeLabResponse).runs)).toEqual([1, 2]);
    expect(outputPane()?.textContent).toBe("stdout:\nsix\nstderr:\ncareful\n");
  });

  it("sends the starter's version of a file the learner cannot edit", async () => {
    const { labs, run } = fakeLabs();
    render(<Held labs={labs} response={{ files: { "main.js": "tampered" }, runs: 0 }} />);

    await clickRun();

    expect(run.mock.calls[0]?.[0].files).toEqual({
      "main.js": main.content,
      "solution.js": solution.content,
      "helpers.js": helpers.content,
    });
  });

  it("passes sqlSetup to the run", async () => {
    const { labs, run } = fakeLabs();
    render(<Held labs={labs} content={{ ...content, language: "sql", sqlSetup: "CREATE TABLE t (n);" }} />);

    await clickRun();

    expect(run.mock.calls[0]?.[0]).toMatchObject({ runtime: "sql", setup: "CREATE TABLE t (n);" });
  });

  it("runs one at a time, and keeps what was typed during the run", async () => {
    let finish: () => void = () => undefined;
    const run = vi.fn<LabRuntimeHost["run"]>(
      () =>
        new Promise((resolve) => {
          finish = () => {
            resolve(finished);
          };
        }),
    );
    const onChange = vi.fn();
    render(<Held labs={{ ...stubLabHost, run }} onChange={onChange} />);

    await clickRun();
    expect(button("Run")).toBeDisabled();
    await ctrlQuote();
    expect(run).toHaveBeenCalledTimes(1);

    typeInto(editor(), "typed meanwhile");
    await act(async () => {
      finish();
      await Promise.resolve();
    });

    expect(button("Run")).toBeEnabled();
    expect(onChange).toHaveBeenLastCalledWith({
      files: { ...starter.files, "solution.js": "typed meanwhile" },
      runs: 1,
    });
  });

  it.each<[string, LabRuntimeHost["run"], string]>([
    ["times out", () => Promise.resolve({ ...finished, exitOk: false, timedOut: true }), "The run timed out."],
    ["cannot happen", () => Promise.reject(new Error("no sandbox")), "The run failed: no sandbox"],
  ])("says so when a run %s", async (_name, run, message) => {
    render(<Held labs={{ ...stubLabHost, run }} />);

    await clickRun();

    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(button("Run")).toBeEnabled();
  });

  it("restores only the active tab's starter content on Reset file", () => {
    const onChange = vi.fn();
    render(<Held onChange={onChange} response={{ files: { "solution.js": "a", "helpers.js": "b" }, runs: 2 }} />);

    fireEvent.click(tab("helpers.js"));
    fireEvent.click(button("Reset file"));

    expect(text("helpers.js")).toBe(helpers.content);
    expect(onChange).toHaveBeenLastCalledWith({
      files: { "solution.js": "a", "helpers.js": helpers.content },
      runs: 2,
    });
  });

  it("disables Run without a lab host", () => {
    render(<Held />);

    expect(button("Run")).toBeDisabled();
  });

  it.each<[string, Props]>([
    ["readonly", { mode: "readonly" }],
    ["graded", { mode: "graded", result: graded }],
    ["busy", { busy: true }],
  ])("disables Run, Reset file and the editor when %s", async (_name, props) => {
    const { labs, run } = fakeLabs();
    render(<Held labs={labs} {...props} />);

    expect(button("Run")).toBeDisabled();
    expect(button("Reset file")).toBeDisabled();
    expect(editor()).toHaveAttribute("aria-readonly", "true");
    await ctrlQuote();
    expect(run).not.toHaveBeenCalled();
  });

  it("lists the visible tests as not run yet before a grade", () => {
    render(<Held />);

    expect(testRows()).toEqual(["Adds only the even numbers: Not run yet", "Returns 0 for an empty list: Not run yet"]);
  });

  it("shows every test's name and whether it passed once graded", () => {
    render(<Held mode="graded" result={graded} />);

    expect(testRows()).toEqual([
      "Adds only the even numbers: Passed",
      "Returns 0 for an empty list: Failed",
      "Sums numbers read from input: Passed",
      "Copes with a long list: Failed",
    ]);
  });

  it.each<[string, Props]>([
    ["answering", {}],
    ["graded", { mode: "graded", result: graded }],
    ["review", { mode: "review", result: graded }],
    ["readonly", { mode: "readonly" }],
  ])("never puts a hidden test's input, expected output or code in the page when %s", (_name, props) => {
    const { container } = render(<Held {...props} history={{ gradedRawScores: [1] }} />);

    expect(container.innerHTML).not.toContain("SECRET");
  });

  it.each<[number[], boolean]>([
    [[], false],
    [[0.5, 0.2], false],
    [[1], true],
    [[0, 0, 0], true],
  ])("offers the reference solution after the scores %j: %s", (gradedRawScores, offered) => {
    const { container } = render(<Held history={{ gradedRawScores }} />);

    expect(screen.queryByText("Reference solution") !== null).toBe(offered);
    expect(container.textContent.includes("reduce((sum, n)")).toBe(offered);
  });
});
