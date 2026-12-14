import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { MemoryRouter, Route, Routes, useParams } from "react-router";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getCourse, getLesson, listLessons, touchCourseOpened } from "../ipc/db";
import { onProgress, onQuickText, startGeneration, type GenerationProgress, type QuickText } from "../ipc/gen";
import type { Course, Lesson } from "../ipc/types";
import { DiagramBlock } from "../lesson/DiagramBlock";
import { QuickAnswer } from "./QuickAnswer";

// GENERATABLE_DEPTHS is data and an automock would empty it, so the mock holds this one array.
const generatable = vi.hoisted(() => [] as number[]);

vi.mock("../ipc/db");
vi.mock("../ipc/gen", () => ({
  GENERATABLE_DEPTHS: generatable,
  onProgress: vi.fn(),
  onQuickText: vi.fn(),
  startGeneration: vi.fn(),
}));

const QUERY = "how does TCP's three-way handshake work";

const COURSE: Course = {
  id: "c1",
  query: QUERY,
  depth: 1,
  title: null,
  status: "planning",
  planJson: null,
  reviewEnabled: false,
  createdAt: "2026-01-01T00:00:00.000Z",
  lastOpenedAt: null,
};

function lesson(fields: Partial<Lesson> = {}): Lesson {
  return {
    id: "l1",
    courseId: "c1",
    moduleIndex: 0,
    lessonIndex: 0,
    title: QUERY,
    status: "generating",
    kind: "planned",
    contentJson: null,
    summary: null,
    generatedAt: null,
    ...fields,
  };
}

const SAVED = {
  title: QUERY,
  summary: "A handshake.",
  objectives: [],
  blocks: [
    { kind: "text", markdown: "SYN, then SYN-ACK, then ACK.", narrate: true },
    { kind: "diagram", mermaid: "graph TD\n  A --> B", caption: "" },
  ],
};

function Next() {
  return <p>Opened {useParams().courseId}</p>;
}

let sendText: (text: QuickText) => void;
let sendProgress: (progress: GenerationProgress) => void;

async function renderAnswer() {
  render(
    <StrictMode>
      <MemoryRouter initialEntries={["/answer/c1"]}>
        <Routes>
          <Route path="/answer/:courseId" element={<QuickAnswer />} />
          <Route path="/course/:courseId" element={<Next />} />
          <Route path="/answer/new-answer" element={<p>New answer</p>} />
        </Routes>
      </MemoryRouter>
    </StrictMode>,
  );
  await act(() => Promise.resolve());
}

const text = (courseId: string, whole: string): QuickText => ({ courseId, text: whole });
const progress = (phase: GenerationProgress["phase"], message = ""): GenerationProgress => ({
  courseId: "c1",
  lessonId: "l1",
  phase,
  pct: 100,
  message,
});

describe("QuickAnswer", () => {
  // The first diagram loads Mermaid and its lazy chunks from cold, which under load can outlast a test's timeout.
  beforeAll(async () => {
    const { unmount } = render(<DiagramBlock mermaid={"graph TD\n  A --> B"} caption="" />);
    await waitFor(
      () => {
        expect(screen.queryByText("Drawing diagram…")).not.toBeInTheDocument();
      },
      { timeout: 180_000 },
    );
    unmount();
  }, 180_000);

  beforeEach(() => {
    vi.resetAllMocks();
    generatable.splice(0, generatable.length, 1, 2, 3);
    vi.mocked(onQuickText).mockImplementation((callback) => {
      sendText = callback;
      return Promise.resolve(() => undefined);
    });
    vi.mocked(onProgress).mockImplementation((callback) => {
      sendProgress = callback;
      return Promise.resolve(() => undefined);
    });
    vi.mocked(getCourse).mockResolvedValue(COURSE);
    vi.mocked(listLessons).mockResolvedValue([lesson()]);
    vi.mocked(touchCourseOpened).mockResolvedValue(undefined);
    vi.mocked(startGeneration).mockResolvedValue("c2");
  });

  it("says it is writing until the first text arrives, then shows each text so far", async () => {
    await renderAnswer();
    expect(screen.getByRole("status")).toHaveTextContent("Writing the answer…");

    act(() => {
      sendText(text("c1", "SYN "));
    });
    expect(screen.getByText("SYN")).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    act(() => {
      sendText(text("c1", "SYN then ACK"));
    });
    expect(screen.getByText("SYN then ACK")).toBeInTheDocument();
  });

  it("ignores the text of another course", async () => {
    await renderAnswer();

    act(() => {
      sendText(text("other", "Not for this answer"));
    });

    expect(screen.queryByText("Not for this answer")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Writing the answer…");
  });

  it("subscribes before it reads the course, and marks the course opened", async () => {
    await renderAnswer();

    expect(vi.mocked(onQuickText).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(getCourse).mock.invocationCallOrder[0] ?? 0,
    );
    expect(touchCourseOpened).toHaveBeenCalledWith("c1");
  });

  it("reads the saved lesson when it is done and renders its diagram", async () => {
    await renderAnswer();
    act(() => {
      sendText(text("c1", "SYN, then"));
    });
    vi.mocked(getLesson).mockResolvedValue(lesson({ status: "ready", contentJson: SAVED }));

    await act(async () => {
      sendProgress(progress("done"));
      await Promise.resolve();
    });

    expect(await screen.findByText("SYN, then SYN-ACK, then ACK.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: QUERY })).toBeInTheDocument();
    // DiagramBlock renders a figure for the saved diagram.
    expect(document.querySelector("figure, [data-block] svg, [data-block] pre")).not.toBeNull();
    expect(document.querySelectorAll("[data-block]")).toHaveLength(2);
  });

  it("shows a lesson that was already saved when the screen opens", async () => {
    vi.mocked(listLessons).mockResolvedValue([lesson({ status: "ready", contentJson: SAVED })]);

    await renderAnswer();

    expect(await screen.findByText("SYN, then SYN-ACK, then ACK.")).toBeInTheDocument();
  });

  it("replaces the partial text with an alert when the generation fails", async () => {
    await renderAnswer();
    act(() => {
      sendText(text("c1", "Half an ans"));
    });

    act(() => {
      sendProgress(progress("failed", "the answer was cut off"));
    });

    expect(screen.getByRole("alert")).toHaveTextContent("Feynman couldn't generate this: the answer was cut off");
    expect(screen.queryByText("Half an ans")).not.toBeInTheDocument();
  });

  it("reports a course that cannot be opened", async () => {
    vi.mocked(getCourse).mockRejectedValue(new Error("no such course"));

    await renderAnswer();

    expect(screen.getByRole("alert")).toHaveTextContent("The answer could not be opened: no such course");
  });

  describe("Go deeper", () => {
    const button = (name: string) => screen.getByRole("button", { name: new RegExp(name) });

    it.each([
      ["Explainer", 2],
      ["Lesson", 3],
    ] as const)("starts the same question at %s and opens the course", async (name, depth) => {
      await renderAnswer();

      fireEvent.click(button(`Go deeper: ${name}`));

      expect(await screen.findByText("Opened c2")).toBeInTheDocument();
      expect(startGeneration).toHaveBeenCalledExactlyOnceWith(QUERY, depth);
    });

    it("disables the depths that cannot be generated yet and says so", async () => {
      await renderAnswer();

      for (const name of ["Mini-course", "Thorough course"]) {
        const deeper = button(`Go deeper: ${name}`);
        expect(deeper).toBeDisabled();
        expect(deeper).toHaveTextContent("(coming later)");
      }
      expect(button("Go deeper: Explainer")).toBeEnabled();
      expect(button("Go deeper: Explainer")).not.toHaveTextContent("coming later");
    });

    it("starts the generation only once while the first start is pending", async () => {
      vi.mocked(startGeneration).mockReturnValue(new Promise(() => undefined));
      await renderAnswer();

      fireEvent.click(button("Go deeper: Explainer"));
      fireEvent.click(button("Go deeper: Lesson"));

      expect(startGeneration).toHaveBeenCalledTimes(1);
    });

    it("shows an alert when the generation cannot be started", async () => {
      vi.mocked(startGeneration).mockRejectedValue("no key");
      await renderAnswer();

      fireEvent.click(button("Go deeper: Explainer"));

      expect(await screen.findByRole("alert")).toHaveTextContent("Could not start the deeper course: no key");
      expect(button("Go deeper: Explainer")).toBeEnabled();
    });

    it.each([
      ["Mini-course", 4],
      ["Thorough course", 5],
    ] as const)("starts depth %s once the backend can generate it", async (name, depth) => {
      generatable.push(4, 5);
      await renderAnswer();

      fireEvent.click(button(`Go deeper: ${name}`));

      expect(await screen.findByText("Opened c2")).toBeInTheDocument();
      expect(startGeneration).toHaveBeenCalledExactlyOnceWith(QUERY, depth);
    });
  });
});
