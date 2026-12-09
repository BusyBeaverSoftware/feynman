import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { MemoryRouter, Route, Routes, useLocation, useParams } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getCourse, listLessons } from "../ipc/db";
import { generateLesson, onProgress, type GenerationProgress } from "../ipc/gen";
import type { Course, Lesson, LessonStatus } from "../ipc/types";
import { CourseOutline } from "./CourseOutline";

vi.mock("../ipc/db");
vi.mock("../ipc/gen");

const plan = {
  title: "Plan",
  summary: "A plan.",
  depth: 5,
  objectives: [],
  modules: [
    { title: "Foundations", lessons: [] },
    { title: "Going further", lessons: [] },
  ],
  finalAssessment: { objectiveKeys: [], itemCount: 0 },
};

const course = (depth: Course["depth"], planJson: unknown = plan): Course => ({
  id: "c1",
  query: "q",
  depth,
  title: "Course",
  status: "ready",
  planJson,
  reviewEnabled: false,
  createdAt: "2026-01-01T00:00:00.000Z",
  lastOpenedAt: null,
});

const lesson = (id: string, status: LessonStatus, moduleIndex = 0, lessonIndex = 0): Lesson => ({
  id,
  courseId: "c1",
  moduleIndex,
  lessonIndex,
  title: `Lesson ${id}`,
  status,
  kind: "planned",
  contentJson: null,
  summary: null,
  generatedAt: null,
});

const FIVE = [
  lesson("a", "pending"),
  lesson("b", "generating", 0, 1),
  lesson("c", "ready", 1),
  lesson("d", "failed", 1, 1),
  lesson("e", "completed", 1, 2),
];

let emit: (event: GenerationProgress) => void;
const unlisten = vi.fn();

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(onProgress).mockImplementation((callback) => {
    emit = callback;
    return Promise.resolve(unlisten);
  });
  vi.mocked(generateLesson).mockResolvedValue(undefined);
});

/** Follows the route as Course() does, so that the current lesson changes with a navigation. */
function Routed() {
  const { lessonId } = useParams();
  return <CourseOutline courseId="c1" currentLessonId={lessonId} />;
}

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

async function show(rows: Lesson[], current?: string, courseRow = course(5)) {
  vi.mocked(getCourse).mockResolvedValue(courseRow);
  vi.mocked(listLessons).mockResolvedValue(rows);
  const view = render(
    <StrictMode>
      <MemoryRouter initialEntries={[`/course/c1${current ? `/${current}` : ""}`]}>
        <Routes>
          <Route path="/course/:courseId/:lessonId?" element={<Routed />} />
        </Routes>
        <Where />
      </MemoryRouter>
    </StrictMode>,
  );
  await waitFor(() => {
    expect(listLessons).toHaveBeenCalled();
  });
  return view;
}

const progress = (courseId: string, lessonId?: string): GenerationProgress => ({
  courseId,
  lessonId,
  phase: "writing",
  pct: 10,
  message: "",
});

describe("CourseOutline", () => {
  it("shows each status as an icon and a word, with module titles from the plan", async () => {
    await show(FIVE);
    for (const word of ["Not started", "Writing…", "Ready", "Failed", "Done"])
      expect(await screen.findByText(word)).toBeVisible();
    expect(screen.getByRole("heading", { name: "Foundations" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Going further" })).toBeVisible();
    expect(screen.getByRole("link", { name: /Lesson a/ })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: /Lesson c/ })).not.toHaveAttribute("aria-current");
  });

  it("falls back to numbered modules when the plan does not parse", async () => {
    await show(FIVE, undefined, course(5, { nonsense: true }));
    expect(await screen.findByRole("heading", { name: "Module 1" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Module 2" })).toBeVisible();
  });

  it("renders nothing for a depth-3 course", async () => {
    vi.mocked(getCourse).mockResolvedValue(course(3));
    render(
      <MemoryRouter>
        <CourseOutline courseId="c1" currentLessonId={undefined} />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(getCourse).toHaveBeenCalled();
    });
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(listLessons).not.toHaveBeenCalled();
  });

  it("reloads on a progress event of its course, keeping focus, and ignores another course", async () => {
    await show(FIVE);
    const link = await screen.findByRole("link", { name: /Lesson c/ });
    link.focus();
    vi.mocked(listLessons).mockClear();
    vi.mocked(listLessons).mockResolvedValue(FIVE.map((row) => (row.id === "a" ? { ...row, status: "ready" } : row)));

    act(() => {
      emit(progress("other", "x"));
    });
    expect(listLessons).not.toHaveBeenCalled();

    act(() => {
      emit(progress("c1", "a"));
    });
    await waitFor(() => {
      expect(screen.getAllByText("Ready")).toHaveLength(2);
    });
    expect(listLessons).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("link", { name: /Lesson c/ })).toBe(link);
    expect(link).toHaveFocus();
  });

  it("shows the lessons once the plan is done", async () => {
    await show([]);
    expect(screen.queryByText("Not started")).toBeNull();
    vi.mocked(listLessons).mockResolvedValue([lesson("a", "pending")]);
    act(() => {
      emit({ ...progress("c1"), phase: "done", pct: 100 });
    });
    expect(await screen.findByText("Not started")).toBeVisible();
  });

  it("retries only the failed lesson and shows a rejection", async () => {
    await show(FIVE);
    vi.mocked(generateLesson).mockRejectedValueOnce(new Error("no key"));
    fireEvent.click(await screen.findByRole("button", { name: "Retry Lesson d" }));
    expect(generateLesson).toHaveBeenCalledExactlyOnceWith("d");
    expect(await screen.findByRole("alert")).toHaveTextContent("no key");
    expect(screen.getByRole("button", { name: "Retry Lesson d" })).toBeVisible();
    expect(screen.getByTestId("where")).toHaveTextContent("/course/c1");
    expect(listLessons).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Retry Lesson d" }));
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: /Retry/ })).toBeNull();
    });
    expect(screen.getAllByText("Writing…")).toHaveLength(2);
  });

  it("opens the next and previous lesson with Ctrl+] and Ctrl+[, and stops at the ends", async () => {
    await show(FIVE);
    await screen.findByText("Done");
    const press = (code: string, key: string) => fireEvent.keyDown(document.body, { code, key, ctrlKey: true });
    press("BracketLeft", "[");
    expect(screen.getByTestId("where")).toHaveTextContent(/^\/course\/c1$/);
    press("BracketRight", "]");
    expect(screen.getByTestId("where")).toHaveTextContent("/course/c1/b");
    press("BracketRight", "]");
    press("BracketRight", "]");
    expect(screen.getByTestId("where")).toHaveTextContent("/course/c1/d");
    press("BracketLeft", "[");
    expect(screen.getByTestId("where")).toHaveTextContent("/course/c1/c");
  });

  it("does nothing past the last lesson", async () => {
    await show(FIVE, "e");
    await screen.findByText("Done");
    fireEvent.keyDown(document.body, { code: "BracketRight", key: "]", ctrlKey: true });
    expect(screen.getByTestId("where")).toHaveTextContent("/course/c1/e");
  });

  it("stops listening when unmounted", async () => {
    const view = await show(FIVE);
    await screen.findByText("Done");
    view.unmount();
    expect(unlisten).toHaveBeenCalled();
  });
});
