import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { StrictMode } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { GradeResult } from "../activities/core/types";
import { mcqPlugin } from "../activities/mcq";
import {
  getCourse,
  getDraft,
  getLesson,
  listActivities,
  listAttempts,
  listLessons,
  listObjectiveMastery,
  listSuggestionDismissals,
  dismissSuggestion,
  saveAttempt,
  setObjectiveMastery,
  addReadingTime,
  touchCourseOpened,
  updateAttemptResult,
} from "../ipc/db";
import {
  generateLesson,
  generateRemedialLesson,
  onProgress,
  type GenerationPhase,
  type GenerationProgress,
} from "../ipc/gen";
import { listLessonMedia, onMediaUpdated, readMedia, retryMedia } from "../ipc/media";
import { getSettings, type AppSettings } from "../ipc/settings";
import { addReviewCards, setCourseReviewEnabled } from "../ipc/review";
import type { Activity, Attempt, Course as CourseRow, Lesson, LessonStatus, Media } from "../ipc/types";
import d2 from "../lesson/fixtures/lesson.d2.json";
import d3 from "../lesson/fixtures/lesson.d3.json";
import { Course } from "./Course";

vi.mock("../ipc/db");
vi.mock("../ipc/gen");
vi.mock("../ipc/media");
vi.mock("../ipc/review");
vi.mock("../ipc/media");
vi.mock("../ipc/settings");
// jsdom cannot lay out SVG, so the fixture's diagram is not really drawn.
vi.mock("mermaid", () => ({ default: { initialize: vi.fn(), parse: vi.fn(), render: vi.fn() } }));

const course: CourseRow = {
  id: "course-1",
  query: "Why do screens mix red, green and blue?",
  depth: 2,
  title: d2.title,
  status: "ready",
  planJson: null,
  reviewEnabled: false,
  createdAt: "2026-01-01T00:00:00.000Z",
  lastOpenedAt: null,
};

function lessonRow(status: LessonStatus, contentJson: unknown = d2, id = "lesson-1"): Lesson {
  return {
    id,
    courseId: course.id,
    moduleIndex: 0,
    lessonIndex: 0,
    title: course.query,
    status,
    kind: "planned",
    contentJson: status === "ready" || status === "completed" ? contentJson : null,
    summary: null,
    generatedAt: null,
  };
}

/** The rows the backend saves for the fixture's activity blocks. */
const rows: Activity[] = d2.blocks
  .flatMap((block) => (block.activity ? [block.activity] : []))
  .map((activity, position) => ({
    id: `activity-${activity.key}`,
    lessonId: "lesson-1",
    key: activity.key,
    type: activity.type,
    schemaVersion: 1,
    contentJson: activity,
    assessmentKey: null,
    position,
  }));
const MCQ_ID = "activity-primary-colours-of-light";

const grade: GradeResult = {
  rawScore: 0,
  score: 0,
  outcome: "incorrect",
  feedback: "Saved feedback.",
  grader: "deterministic",
  reviewSeeds: [],
};

function attempt(attemptNumber: number, selected: string[], result: GradeResult = grade): Attempt {
  return {
    id: `attempt-${String(attemptNumber)}`,
    activityId: MCQ_ID,
    attemptNumber,
    responseJson: { selected },
    hintsUsed: 0,
    confidence: null,
    startedAt: "2026-01-01T00:00:00.000Z",
    submittedAt: "2026-01-01T00:00:05.000Z",
    resultJson: result,
    score: result.score,
    outcome: result.outcome,
  };
}

let emit: (progress: GenerationProgress) => void;
const unlisten = vi.fn();
const mediaListeners: ((media: Media) => void)[] = []; // Course and the narration hook both listen
const emitMedia = (media: Media) => {
  mediaListeners.forEach((listener) => {
    listener(media);
  });
};
const unlistenMedia = vi.fn();

function progressedFor(lessonId: string, phase: GenerationPhase): GenerationProgress {
  return { courseId: course.id, lessonId, phase, pct: 100, message: "" };
}

function progressed(phase: GenerationPhase, pct: number, message = "", courseId = course.id) {
  return act(async () => {
    emit({ courseId, lessonId: "lesson-1", phase, pct, message });
    await Promise.resolve();
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getCourse).mockResolvedValue(course);
  vi.mocked(touchCourseOpened).mockResolvedValue();
  vi.mocked(addReadingTime).mockResolvedValue();
  vi.mocked(listLessons).mockResolvedValue([lessonRow("ready")]);
  vi.mocked(listActivities).mockResolvedValue(rows);
  vi.mocked(listAttempts).mockResolvedValue([]);
  vi.mocked(getDraft).mockResolvedValue(null);
  vi.mocked(saveAttempt).mockResolvedValue(attempt(1, ["red"]));
  vi.mocked(listObjectiveMastery).mockResolvedValue([]);
  vi.mocked(setObjectiveMastery).mockResolvedValue();
  mediaListeners.length = 0;
  vi.mocked(listLessonMedia).mockResolvedValue([]);
  vi.mocked(retryMedia).mockResolvedValue();
  vi.mocked(readMedia).mockResolvedValue(new ArrayBuffer(4));
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:image", revokeObjectURL: vi.fn() }));
  vi.mocked(onMediaUpdated).mockImplementation((callback) => {
    mediaListeners.push(callback);
    return Promise.resolve(unlistenMedia);
  });
  vi.mocked(getSettings).mockResolvedValue({ "tts.autoNarrate": true } as AppSettings);
  vi.mocked(onProgress).mockImplementation((callback) => {
    emit = callback;
    return Promise.resolve(unlisten);
  });
});

function renderReader(path = "/course/course-1") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <button type="button">Elsewhere</button>
      <Routes>
        <Route path="/course/:courseId/:lessonId?" element={<Course />} />
      </Routes>
    </MemoryRouter>,
    { wrapper: StrictMode },
  );
}

const title = () => screen.findByRole("heading", { level: 1, name: d2.title });
/** The card of the multiple-choice activity. */
function mcq() {
  const section = screen.getByText("Which of these are primary colours of light?").closest("section");
  if (!section) throw new Error("no multiple-choice card");
  return within(section);
}

async function answer(option: RegExp) {
  fireEvent.click(mcq().getByRole("checkbox", { name: option }));
  await act(async () => {
    fireEvent.click(mcq().getByRole("button", { name: "Check" }));
    await Promise.resolve();
  });
}

describe("Course", () => {
  it("follows a generating lesson and renders it when done, without moving focus", async () => {
    vi.mocked(listLessons).mockResolvedValue([lessonRow("generating")]);
    vi.mocked(getLesson).mockResolvedValue(lessonRow("ready"));
    renderReader();
    expect(await screen.findByText("Generating the lesson…")).toHaveAttribute("role", "status");
    const elsewhere = screen.getByRole("button", { name: "Elsewhere" });
    elsewhere.focus();

    await progressed("writing", 10);
    expect(screen.getByRole("status")).toHaveTextContent("writing (10%)");
    await progressed("validating", 80);
    expect(screen.getByRole("status")).toHaveTextContent("validating (80%)");
    await progressed("done", 100, "", "another-course");
    expect(screen.getByRole("status")).toHaveTextContent("validating (80%)");
    expect(getLesson).not.toHaveBeenCalled();

    await progressed("done", 100);

    expect(await title()).toBeInTheDocument();
    expect(getLesson).toHaveBeenCalledWith("lesson-1");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(elsewhere).toHaveFocus();
  });

  describe("images", () => {
    const withImage = {
      ...d2,
      blocks: [
        d2.blocks[0],
        {
          kind: "image",
          request: {
            query: "rgb subpixels",
            alt: "Subpixels up close",
            purpose: "illustrative",
            allowGenerated: false,
          },
        },
        ...d2.blocks.slice(1),
      ],
    };

    function mediaRow(patch: Partial<Media>): Media {
      return {
        id: "media-1",
        courseId: course.id,
        lessonId: "lesson-1",
        blockIndex: 1,
        kind: "image",
        status: "pending",
        requestJson: null,
        localPath: null,
        remoteUrl: null,
        source: null,
        license: null,
        attribution: null,
        sha256: null,
        failure: null,
        mime: null,
        title: null,
        ...patch,
      };
    }

    beforeEach(() => {
      vi.mocked(listLessons).mockResolvedValue([lessonRow("ready", withImage)]);
    });

    it("shows the text at once and the placeholder while the image is pending", async () => {
      vi.mocked(listLessonMedia).mockReturnValue(new Promise(() => undefined));
      renderReader();
      await title();

      expect(screen.getByText("Look closely at a white area", { exact: false })).toBeInTheDocument();
      expect(screen.getByText("Finding an image…")).toHaveAttribute("aria-busy", "true");
    });

    it("updates the block from a media event, without reloading the lesson", async () => {
      vi.mocked(listLessonMedia).mockResolvedValue([mediaRow({})]);
      renderReader();
      await title();
      await screen.findByText("Finding an image…");

      await act(async () => {
        emitMedia(
          mediaRow({ status: "ready", attribution: "A. Photographer", license: "CC BY 4.0", mime: "image/png" }),
        );
        await Promise.resolve();
      });

      expect(await screen.findByRole("img", { name: "Subpixels up close" })).toBeInTheDocument();
      expect(screen.getByText("A. Photographer · CC BY 4.0")).toBeInTheDocument();
      expect(getLesson).not.toHaveBeenCalled();
    });

    it("retries a failed download", async () => {
      vi.mocked(listLessonMedia).mockResolvedValue([mediaRow({ status: "failed", failure: "network" })]);
      renderReader();
      await title();

      fireEvent.click(await screen.findByRole("button", { name: "Retry" }));

      expect(retryMedia).toHaveBeenCalledWith("media-1");
      expect(screen.getByText("Finding an image…")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    });

    it("puts the failed row back when the retry is refused", async () => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      vi.mocked(retryMedia).mockRejectedValue(new Error("no"));
      vi.mocked(listLessonMedia).mockResolvedValue([mediaRow({ status: "failed", failure: "network" })]);
      renderReader();
      await title();

      fireEvent.click(await screen.findByRole("button", { name: "Retry" }));

      expect(await screen.findByRole("button", { name: "Retry" })).toBeInTheDocument();
    });

    it("ignores a media event for another lesson", async () => {
      renderReader();
      await title();
      await screen.findByText("Finding an image…");

      await act(async () => {
        emitMedia(mediaRow({ lessonId: "lesson-2", status: "failed", failure: "no_match" }));
        await Promise.resolve();
      });

      expect(screen.queryByText("No suitable licensed image found")).toBeNull();
    });
  });

  it("reloads no lesson for an event that names none", async () => {
    vi.mocked(listLessons).mockResolvedValue([lessonRow("generating")]);
    renderReader();
    await screen.findByRole("status");

    await act(async () => {
      emit({ courseId: course.id, phase: "done", pct: 100, message: "The course is planned" });
      await Promise.resolve();
    });

    expect(getLesson).not.toHaveBeenCalled();
  });

  describe("depth 4 and 5 courses", () => {
    const deep = { ...course, depth: 4 };

    it("asks for a pending lesson once, and never for depth 2 or 3", async () => {
      vi.mocked(getCourse).mockResolvedValue(deep);
      vi.mocked(listLessons).mockResolvedValue([lessonRow("pending")]);
      vi.mocked(generateLesson).mockResolvedValue();
      const first = renderReader();
      await screen.findByText("Generating the lesson…");
      expect(generateLesson).toHaveBeenCalledExactlyOnceWith("lesson-1");
      first.unmount();

      vi.mocked(generateLesson).mockClear();
      vi.mocked(getCourse).mockResolvedValue({ ...course, depth: 3 });
      vi.mocked(listLessons).mockResolvedValue([lessonRow("pending")]);
      renderReader();
      await screen.findByText("Generating the lesson…");
      expect(generateLesson).not.toHaveBeenCalled();
    });

    describe("a project activity, which only depth 5 allows", () => {
      const project = {
        kind: "activity",
        activity: {
          type: "project",
          key: "tide-project",
          prompt: "Model the tides.",
          objectiveKeys: ["tides"],
          difficulty: 3,
          bloom: "create",
          points: 20,
          hints: [],
          explanation: "A capstone.",
          estimatedSeconds: 600,
          brief: "Model the tides.",
          deliverables: [{ key: "notes", description: "Your notes", kind: "text" }],
          rubric: [{ key: "clear", criterion: "Clear", points: 1 }],
          milestones: [],
        },
      };
      const blocks = [...d3.blocks.filter((block) => block.kind !== "assessment" && block.kind !== "video"), project];
      const open = (kind: Lesson["kind"]) => {
        vi.mocked(getCourse).mockResolvedValue({ ...course, depth: 5 });
        vi.mocked(listLessons).mockResolvedValue([{ ...lessonRow("ready", { ...d3, blocks }), kind }]);
        renderReader();
      };

      it("is unreadable in a remedial lesson, which is read with the depth-3 schema", async () => {
        open("remedial");
        expect(await screen.findByText("This lesson cannot be shown")).toBeInTheDocument();
      });

      it("is shown in a planned lesson of the same course", async () => {
        open("planned");
        expect(await screen.findByRole("heading", { name: d3.title })).toBeInTheDocument();
        expect(screen.queryByText("This lesson cannot be shown")).not.toBeInTheDocument();
      });
    });

    it("shows the planning status, then loads the first lesson after the plan is done", async () => {
      vi.mocked(getCourse).mockResolvedValue({ ...deep, status: "planning" });
      vi.mocked(listLessons).mockResolvedValue([]);
      vi.mocked(generateLesson).mockResolvedValue();
      renderReader();
      expect(await screen.findByText("Planning the course…")).toHaveAttribute("role", "status");

      vi.mocked(listLessons).mockResolvedValue([lessonRow("generating")]);
      await act(async () => {
        emit({ courseId: course.id, phase: "done", pct: 100, message: "" });
        await Promise.resolve();
      });

      expect(await screen.findByText(/Generating the lesson/)).toBeInTheDocument();
      expect(generateLesson).toHaveBeenCalledExactlyOnceWith("lesson-1");
    });

    it("shows an alert for a failed course with no lessons", async () => {
      vi.mocked(getCourse).mockResolvedValue({ ...deep, status: "failed" });
      vi.mocked(listLessons).mockResolvedValue([]);
      renderReader();

      expect(await screen.findByRole("alert")).toBeInTheDocument();
      expect(screen.queryByText(/no such lesson/)).toBeNull();
    });

    it("shows a rejected generate_lesson as the load failure", async () => {
      vi.mocked(getCourse).mockResolvedValue(deep);
      vi.mocked(listLessons).mockResolvedValue([lessonRow("pending")]);
      vi.mocked(generateLesson).mockRejectedValue(new Error("no key"));
      renderReader();

      expect(await screen.findByRole("alert")).toHaveTextContent("no key");
    });
  });

  it("shows a failed lesson as an alert", async () => {
    vi.mocked(listLessons).mockResolvedValue([lessonRow("failed")]);
    renderReader();

    expect(await screen.findByRole("alert")).toHaveTextContent("The lesson could not be generated.");
  });

  it("shows why a generation failed while it was being watched", async () => {
    vi.mocked(listLessons).mockResolvedValue([lessonRow("generating")]);
    vi.mocked(getLesson).mockResolvedValue(lessonRow("failed"));
    renderReader();
    await screen.findByRole("status");

    await progressed("failed", 100, "The model declined.");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The lesson could not be generated. The model declined.",
    );
  });

  it("renders the blocks in order, and no image or video yet", async () => {
    renderReader();
    await title();

    const article = screen.getByRole("article");
    const text = article.textContent;
    const positions = [
      "Look closely at a white area",
      "Key idea",
      "Mixing light is",
      "Pairs of primaries add", // the diagram's caption
      "Why three, and why these three?",
      "Which of these are primary colours of light?",
      "A pixel has its red and blue subpixels",
      "List what is emitting",
      "Magenta.",
      "Complete the sentence.",
      "Paint behaves the other way round",
    ].map((part) => text.indexOf(part));
    expect(positions).not.toContain(-1);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(screen.getByRole("complementary")).toHaveTextContent("Key idea");
    expect(within(screen.getByRole("region", { name: "Worked example" })).getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getAllByRole("button", { name: "Check" })).toHaveLength(2);
    expect(article.querySelector("img, video, iframe, svg")).toBeNull();
    expect(touchCourseOpened).toHaveBeenCalledWith("course-1");
  });

  it("renders an assessment as a titled list of its activities", async () => {
    const activities = rows.map((row) => row.contentJson);
    const blocks = [{ kind: "assessment", title: "Check yourself", activities, passThreshold: 0.7 }];
    vi.mocked(listLessons).mockResolvedValue([lessonRow("ready", { ...d2, blocks })]);
    renderReader();

    const heading = await screen.findByRole("heading", { level: 2, name: "Check yourself" });
    const section = heading.parentElement;
    if (!section) throw new Error("no assessment section");
    expect(within(section).getAllByRole("button", { name: "Check" })).toHaveLength(2);
  });

  it("shows an activity without a row as unsupported", async () => {
    vi.mocked(listActivities).mockResolvedValue(rows.slice(1));
    renderReader();
    await title();

    expect(screen.getByText("This activity type is not supported by this version of Feynman.")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Check" })).toHaveLength(1);
  });

  it("shows nothing of a lesson whose content does not parse", async () => {
    vi.mocked(listLessons).mockResolvedValue([lessonRow("ready", { ...d2, blocks: [{ kind: "poem" }] })]);
    renderReader();

    expect(await screen.findByRole("alert")).toHaveTextContent("This lesson cannot be shown");
    expect(screen.queryByRole("article")).not.toBeInTheDocument();
  });

  it("opens the lesson the route names", async () => {
    const named = lessonRow("ready", { ...d2, title: "The second lesson" }, "lesson-2");
    vi.mocked(listLessons).mockResolvedValue([lessonRow("ready"), named]);
    renderReader("/course/course-1/lesson-2");

    expect(await screen.findByRole("heading", { level: 1, name: "The second lesson" })).toBeInTheDocument();
    expect(listActivities).toHaveBeenCalledWith("lesson-2");
  });

  it("says why a course could not be opened", async () => {
    vi.mocked(getCourse).mockRejectedValue("no such course");
    renderReader();

    expect(await screen.findByRole("alert")).toHaveTextContent("The course could not be opened: no such course");
  });

  it("saves one attempt for an answered activity", async () => {
    renderReader();
    await title();

    await answer(/Red/);

    expect(saveAttempt).toHaveBeenCalledTimes(1);
    const saved = vi.mocked(saveAttempt).mock.calls[0]?.[0];
    const result = saved?.resultJson as GradeResult;
    expect(saved).toEqual({
      activityId: MCQ_ID,
      responseJson: { selected: ["red"] },
      hintsUsed: 0,
      confidence: null,
      startedAt: expect.any(String) as string,
      submittedAt: expect.any(String) as string,
      resultJson: result,
      score: result.score,
      outcome: result.outcome,
    });
    expect(result).toMatchObject({ grader: "deterministic", outcome: "partial" });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps the grade on screen when the attempt cannot be saved", async () => {
    vi.mocked(saveAttempt).mockRejectedValue("disk full");
    renderReader();
    await title();

    await answer(/Red/);

    expect(screen.getByRole("alert")).toHaveTextContent("Your answer could not be saved: disk full");
    expect(mcq().getByText("Partly correct")).toBeInTheDocument();
  });

  it("opens answering with a saved draft instead of the latest attempt", async () => {
    vi.mocked(listAttempts).mockImplementation((id) => Promise.resolve(id === MCQ_ID ? [attempt(1, ["yellow"])] : []));
    vi.mocked(getDraft).mockImplementation((id) =>
      Promise.resolve(
        id === MCQ_ID
          ? { activityId: id, responseJson: { selected: ["blue"] }, savedAt: "2026-01-01T00:00:00.000Z" }
          : null,
      ),
    );
    renderReader();
    await title();

    expect(mcq().getByRole("checkbox", { name: /Blue/ })).toBeChecked();
    expect(mcq().getByRole("checkbox", { name: /Blue/ })).toBeEnabled();
    expect(mcq().queryByText("Saved feedback.")).not.toBeInTheDocument();
  });

  it("restores the latest attempt, and Try again starts the next one", async () => {
    const latest: GradeResult = { ...grade, rawScore: 0.5, score: 0.5, outcome: "partial" };
    vi.mocked(listAttempts).mockImplementation((id) =>
      Promise.resolve(id === MCQ_ID ? [attempt(1, ["yellow"]), attempt(2, ["blue"], latest)] : []),
    );
    renderReader();
    await title();

    expect(mcq().getByText("Partly correct")).toBeInTheDocument();
    expect(mcq().getByText("Saved feedback.")).toBeInTheDocument();
    expect(mcq().getByRole("checkbox", { name: /Blue/ })).toBeChecked();
    expect(mcq().getByRole("checkbox", { name: /Blue/ })).toBeDisabled();
    expect(mcq().getByRole("checkbox", { name: /Yellow/ })).not.toBeChecked();
    expect(saveAttempt).not.toHaveBeenCalled();

    fireEvent.click(mcq().getByRole("button", { name: "Try again" }));
    expect(mcq().queryByText("Saved feedback.")).not.toBeInTheDocument();
    expect(mcq().getByRole("checkbox", { name: /Blue/ })).not.toBeChecked();
    await answer(/Red/);

    expect(saveAttempt).toHaveBeenCalledTimes(1);
  });

  it("saves a self-grade onto the attempt it replaces, without a new attempt", async () => {
    vi.mocked(listAttempts).mockImplementation((id) =>
      Promise.resolve(id === MCQ_ID ? [attempt(1, ["red"], { ...grade, grader: "ai" })] : []),
    );
    vi.mocked(updateAttemptResult).mockResolvedValue(attempt(1, ["red"]));
    renderReader();
    await title();

    await act(async () => {
      fireEvent.click(mcq().getByRole("button", { name: "Disagree" }));
      await Promise.resolve();
    });
    fireEvent.click(mcq().getByRole("radio", { name: "Correct" }));
    await act(async () => {
      fireEvent.click(mcq().getByRole("button", { name: "Use my grade" }));
      await Promise.resolve();
    });

    expect(updateAttemptResult).toHaveBeenCalledTimes(1);
    const [activityId, attemptNumber, result] = vi.mocked(updateAttemptResult).mock.calls[0] ?? [];
    expect(activityId).toBe(MCQ_ID);
    expect(attemptNumber).toBe(1);
    expect(result?.resultJson).toMatchObject({ grader: "self", overriddenByLearner: true, outcome: "correct" });
    expect(result).toMatchObject({ score: 1, outcome: "correct" });
    expect(saveAttempt).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("says so when a self-grade cannot be saved", async () => {
    vi.mocked(listAttempts).mockImplementation((id) =>
      Promise.resolve(id === MCQ_ID ? [attempt(1, ["red"], { ...grade, grader: "ai" })] : []),
    );
    vi.mocked(updateAttemptResult).mockRejectedValue("not found");
    renderReader();
    await title();

    await act(async () => {
      fireEvent.click(mcq().getByRole("button", { name: "Disagree" }));
      await Promise.resolve();
    });
    fireEvent.click(mcq().getByRole("radio", { name: "Correct" }));
    await act(async () => {
      fireEvent.click(mcq().getByRole("button", { name: "Use my grade" }));
      await Promise.resolve();
    });

    expect(screen.getByRole("alert")).toHaveTextContent("Your answer could not be saved: not found");
  });

  it("limits the reader column to 72 characters and leaves the tab order alone", async () => {
    const { container } = renderReader();
    await title();

    // .lesson is held to the 72ch measure in theme/base.css (checked by theme/stylesheet.test.ts).
    expect(screen.getByRole("article")).toHaveClass("lesson");
    const positive = [...container.querySelectorAll<HTMLElement>("[tabindex]")].filter(
      (element) => element.tabIndex > 0,
    );
    expect(positive).toEqual([]);
  });

  it("stops listening when it is left", async () => {
    const { unmount } = renderReader();
    await title();
    unlisten.mockClear(); // StrictMode's first effect run has already stopped its own listener

    unmount();

    // The reader and the outline each listen to progress.
    expect(unlisten).toHaveBeenCalledTimes(2);
  });
});

describe("Course spaced review", () => {
  const toggle = () => screen.getByRole("checkbox", { name: "Add to review" });
  const seeded: GradeResult = {
    ...grade,
    reviewSeeds: [{ itemKey: "saved", front: "Saved front", back: "Saved back" }],
  };
  const reviewing = (depth: number, reviewEnabled: boolean) => {
    vi.mocked(getCourse).mockResolvedValue({ ...course, depth, reviewEnabled });
  };
  async function click(element: HTMLElement) {
    await act(async () => {
      fireEvent.click(element);
      await Promise.resolve();
    });
  }

  it("adds the cards of a graded answer after saving it, in a review-enabled course", async () => {
    reviewing(2, true);
    renderReader();
    await title();

    await answer(/Red/);

    expect(addReviewCards).toHaveBeenCalledExactlyOnceWith(MCQ_ID, [
      expect.objectContaining({ itemKey: "primary-colours-of-light" }),
    ]);
    expect(vi.mocked(saveAttempt).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(addReviewCards).mock.invocationCallOrder[0] ?? 0,
    );

    await click(mcq().getByRole("button", { name: "Try again" }));
    await answer(/Red/);

    // The same item keys again, which the store ignores.
    expect(addReviewCards).toHaveBeenCalledTimes(2);
    const keys = vi.mocked(addReviewCards).mock.calls.map(([id, cards]) => [id, cards.map((card) => card.itemKey)]);
    expect(keys[1]).toEqual(keys[0]);
  });

  it("adds no cards while review is off", async () => {
    renderReader();
    await title();

    await answer(/Red/);

    expect(toggle()).not.toBeChecked();
    expect(addReviewCards).not.toHaveBeenCalled();
  });

  it("adds no cards for an answer that could not be saved", async () => {
    reviewing(2, true);
    vi.mocked(saveAttempt).mockRejectedValue("disk full");
    renderReader();
    await title();

    await answer(/Red/);

    expect(addReviewCards).not.toHaveBeenCalled();
  });

  it("says that the cards could not be added, not that the answer was lost", async () => {
    reviewing(2, true);
    vi.mocked(addReviewCards).mockRejectedValue("disk full");
    renderReader();
    await title();

    await answer(/Red/);

    expect(screen.getByRole("alert")).toHaveTextContent("Add to review failed: disk full");
  });

  it("adds the cards of earlier answers when review is turned on, and keeps them when off", async () => {
    vi.mocked(listAttempts).mockImplementation((id) =>
      Promise.resolve(id === MCQ_ID ? [attempt(1, ["red"], seeded)] : []),
    );
    renderReader();
    await title();

    await click(toggle());

    expect(setCourseReviewEnabled).toHaveBeenCalledExactlyOnceWith("course-1", true);
    expect(toggle()).toBeChecked();
    expect(addReviewCards).toHaveBeenCalledExactlyOnceWith(MCQ_ID, [
      expect.objectContaining({ itemKey: "saved", front: "Saved front", back: "Saved back" }),
    ]);

    await click(toggle());

    expect(setCourseReviewEnabled).toHaveBeenLastCalledWith("course-1", false);
    expect(toggle()).not.toBeChecked();
    expect(addReviewCards).toHaveBeenCalledTimes(1);
  });

  it("adds the cards of an answer given before review was turned on in this visit", async () => {
    renderReader();
    await title();
    await answer(/Red/);
    const result = vi.mocked(saveAttempt).mock.calls[0]?.[0].resultJson as GradeResult;
    vi.mocked(listAttempts).mockImplementation((id) =>
      Promise.resolve(id === MCQ_ID ? [attempt(1, ["red"], result)] : []),
    );

    await click(toggle());

    expect(addReviewCards).toHaveBeenCalledExactlyOnceWith(MCQ_ID, expect.any(Array));
  });

  it("leaves review off when it cannot be turned on", async () => {
    vi.mocked(setCourseReviewEnabled).mockRejectedValue("disk full");
    renderReader();
    await title();

    await click(toggle());

    expect(toggle()).not.toBeChecked();
    expect(screen.getByRole("alert")).toHaveTextContent("Add to review failed: disk full");
    expect(addReviewCards).not.toHaveBeenCalled();
  });

  it.each([
    [1, false],
    [2, true],
    [3, true],
    [4, false],
    [5, false],
  ])("offers the toggle at depth %i: %s", async (depth, offered) => {
    reviewing(depth, depth >= 4);
    vi.mocked(listLessons).mockResolvedValue([lessonRow("ready")]);
    renderReader();
    await screen.findByRole(offered || depth === 2 ? "article" : "main");
    await act(() => Promise.resolve());

    expect(screen.queryByRole("checkbox", { name: "Add to review" }) !== null).toBe(offered);
  });
});

describe("Course keyboard shortcuts", () => {
  const press = (key: string) => fireEvent.keyDown(document.activeElement ?? document.body, { key });
  const blocks = () => Array.from(screen.getByRole("article").querySelectorAll<HTMLElement>("[data-block]"));

  it("moves focus between the blocks that show something with J and K", async () => {
    renderReader();
    await title();
    const shown = blocks();
    expect(shown).toHaveLength(d2.blocks.filter(({ kind }) => !["image", "video"].includes(kind)).length);
    for (const block of shown) expect(block).not.toBeEmptyDOMElement();

    press("j");
    expect(shown[0]).toHaveFocus();
    press("j");
    expect(shown[1]).toHaveFocus();
    press("k");
    expect(shown[0]).toHaveFocus();
    press("k");
    expect(shown[0]).toHaveFocus(); // nothing before the first

    shown.at(-1)?.focus();
    press("j");
    expect(shown.at(-1)).toHaveFocus(); // nothing after the last
  });

  it("moves on from the block that holds the focused control", async () => {
    renderReader();
    await title();
    const hint = mcq().getByRole("button", { name: /^Hint/ });
    const index = blocks().findIndex((block) => block.contains(hint));
    hint.focus();

    press("j");
    expect(blocks()[index + 1]).toHaveFocus();
  });

  it("leaves J alone on a checkbox", async () => {
    renderReader();
    await title();
    const [checkbox] = mcq().getAllByRole("checkbox");
    checkbox?.focus();

    press("j");
    expect(checkbox).toHaveFocus();
  });
});

describe("Course mastery", () => {
  it("updates the mastery of the activity's objectives after a graded attempt is saved", async () => {
    vi.mocked(listObjectiveMastery).mockResolvedValue([
      { courseId: course.id, objectiveKey: "additive-colour", mastery: 0.4, evidenceCount: 1, updatedAt: "" },
    ]);
    renderReader();
    await title();

    await answer(/Red/);

    const score = vi.mocked(saveAttempt).mock.calls[0]?.[0].score ?? NaN;
    await waitFor(() => {
      expect(setObjectiveMastery).toHaveBeenCalledExactlyOnceWith(
        course.id,
        "additive-colour",
        0.6 * 0.4 + 0.4 * score,
        2,
      );
    });
  });

  it("changes no mastery when the attempt cannot be saved", async () => {
    vi.mocked(saveAttempt).mockRejectedValue("disk full");
    renderReader();
    await title();

    await answer(/Red/);

    expect(listObjectiveMastery).not.toHaveBeenCalled();
    expect(setObjectiveMastery).not.toHaveBeenCalled();
  });

  it("says when the mastery cannot be updated", async () => {
    vi.mocked(setObjectiveMastery).mockRejectedValue("disk full");
    renderReader();
    await title();

    await answer(/Red/);

    expect(await screen.findByRole("alert")).toHaveTextContent("Your progress could not be updated: disk full");
  });
});

describe("Course assessment", () => {
  const FILL_ID = "activity-red-plus-green";
  const activities = rows.map((row) => row.contentJson);
  const blocks = [{ kind: "assessment", title: "Check yourself", activities, passThreshold: 0.7 }];
  const right: GradeResult = { ...grade, rawScore: 1, score: 1, outcome: "correct" };

  beforeEach(() => {
    vi.mocked(listLessons).mockResolvedValue([lessonRow("ready", { ...d2, blocks })]);
  });

  /** Both items answered before: the multiple choice (2 points) wrongly at last, the blank (1 point) rightly. */
  function answeredBefore() {
    vi.mocked(listAttempts).mockImplementation((id) =>
      Promise.resolve(
        id === MCQ_ID
          ? [attempt(1, ["red"], right), attempt(2, ["yellow"])]
          : [{ ...attempt(1, [], right), activityId: FILL_ID, responseJson: { values: { mix: "yellow" } } }],
      ),
    );
  }

  const heading = () => screen.findByRole("heading", { level: 2, name: "Check yourself" });

  it("shows the score from the latest attempts when the lesson is reopened", async () => {
    answeredBefore();
    renderReader();
    await heading();

    expect(screen.getByRole("status")).toHaveTextContent("Score: 33% – Not passed");
  });

  it("returns every item to answering on Retake, and saves new attempts for the same activities", async () => {
    answeredBefore();
    renderReader();
    await heading();

    fireEvent.click(screen.getByRole("button", { name: "Retake" }));

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.queryByText("Saved feedback.")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
    expect(screen.getByRole("textbox")).toHaveValue("");
    for (const checkbox of screen.getAllByRole("checkbox")) {
      expect(checkbox).not.toBeChecked();
      expect(checkbox).toBeEnabled();
    }
    expect(screen.getByRole("button", { name: "Submit assessment" })).toBeDisabled();

    await answer(/Red/);
    expect(saveAttempt).toHaveBeenLastCalledWith(expect.objectContaining({ activityId: MCQ_ID }));
    expect(screen.getByRole("button", { name: "Submit assessment" })).toBeDisabled();

    fireEvent.change(screen.getByRole("textbox"), { target: { value: "yellow" } });
    const check = screen.getAllByRole("button", { name: "Check" }).at(-1);
    await act(async () => {
      if (check) fireEvent.click(check);
      await Promise.resolve();
    });
    expect(saveAttempt).toHaveBeenLastCalledWith(expect.objectContaining({ activityId: FILL_ID }));
    expect(saveAttempt).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByRole("button", { name: "Submit assessment" }));
    expect(screen.getByRole("status")).toHaveTextContent("Score:");
  });

  it("gives a card the rawScores of its saved attempts in order, and none once retaken", async () => {
    const scored = (rawScore: number): GradeResult => ({ ...grade, rawScore, score: rawScore / 2, outcome: "partial" });
    vi.mocked(listAttempts).mockImplementation((id) =>
      Promise.resolve(
        id === MCQ_ID
          ? [attempt(1, ["red"], scored(0.2)), attempt(2, ["blue"], scored(0.9)), attempt(3, ["red"], scored(0.5))]
          : [{ ...attempt(1, [], right), activityId: FILL_ID, responseJson: { values: { mix: "yellow" } } }],
      ),
    );
    const view = vi.spyOn(mcqPlugin, "View");
    onTestFinished(() => {
      view.mockRestore();
    });
    const history = () => view.mock.lastCall?.[0].history;
    renderReader();
    await heading();

    expect(history()).toEqual({ gradedRawScores: [0.2, 0.9, 0.5] });

    fireEvent.click(screen.getByRole("button", { name: "Retake" }));

    expect(history()).toEqual({ gradedRawScores: [] });
  });

  it("does not count an answer that could not be saved towards the take", async () => {
    answeredBefore();
    renderReader();
    await heading();
    fireEvent.click(screen.getByRole("button", { name: "Retake" }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "yellow" } });
    const check = screen.getAllByRole("button", { name: "Check" }).at(-1);
    await act(async () => {
      if (check) fireEvent.click(check);
      await Promise.resolve();
    });
    vi.mocked(saveAttempt).mockRejectedValue("disk full");

    await answer(/Red/);

    expect(screen.getByRole("alert")).toHaveTextContent("Your answer could not be saved: disk full");
    expect(screen.getByRole("button", { name: "Submit assessment" })).toBeDisabled();
  });

  it("has no timer", async () => {
    answeredBefore();
    const { container } = renderReader();
    await heading();
    const timing = /elapsed|remaining|time left|\d+:\d{2}|\d+\s*(s|sec|seconds?|min|minutes?)\b/i;

    for (const step of [() => undefined, () => fireEvent.click(screen.getByRole("button", { name: "Retake" }))]) {
      step();
      expect(screen.queryByRole("timer")).not.toBeInTheDocument();
      expect(container.textContent).not.toMatch(timing);
    }
  });
});

describe("narration", () => {
  it("plays with Space, marking the block being read without moving focus", async () => {
    vi.mocked(listLessonMedia).mockResolvedValue([
      {
        id: "media-1",
        courseId: course.id,
        lessonId: "lesson-1",
        blockIndex: 0,
        kind: "narration",
        status: "ready",
        requestJson: null,
        localPath: null,
        remoteUrl: null,
        source: null,
        license: null,
        attribution: null,
        sha256: null,
        failure: null,
        mime: "audio/ogg",
        title: null,
      },
    ]);
    vi.mocked(readMedia).mockResolvedValue(new ArrayBuffer(4));
    URL.createObjectURL = vi.fn(() => "blob:narration");
    URL.revokeObjectURL = vi.fn();
    const { container } = renderReader();
    await screen.findByRole("button", { name: "Play narration (Space)" });
    const focused = document.activeElement;

    fireEvent.keyDown(document.body, { key: " " });

    expect(await screen.findByText("Reading block 1 of 1")).toBeInTheDocument();
    const current = container.querySelectorAll('[aria-current="true"]');
    expect(current).toHaveLength(1);
    expect(current[0]).toHaveAttribute("data-block");
    expect((current[0] as HTMLElement).style.borderLeft).toMatch(/^4px solid currentcolor$/i);
    expect(document.activeElement).toBe(focused);
  });

  it("shows no narration bar for a lesson without narration", async () => {
    renderReader();
    await screen.findByRole("heading", { level: 1 });
    // Space keeps its default (scrolling) when there is nothing to narrate.
    expect(fireEvent.keyDown(document.body, { key: " " })).toBe(true);
    expect(screen.queryByRole("button", { name: /narration/i })).toBeNull();
  });
});

describe("Course suggestion card", () => {
  const FILL_ID = "activity-red-plus-green";
  const activities = rows.map((row) => row.contentJson);
  const blocks = [{ kind: "assessment", title: "Check yourself", activities, passThreshold: 0.7 }];
  const objectives = [{ key: "additive-colour", text: "Explain how adding light from three emitters works" }];
  const weak = (objectiveKey: string, mastery: number, evidenceCount = 2) => ({
    courseId: course.id,
    objectiveKey,
    mastery,
    evidenceCount,
    updatedAt: "",
  });

  /** Opens the lesson at the given depth, answers both items and submits. */
  async function submit(depth: number, content: object = { ...(depth >= 4 ? d3 : d2), objectives, blocks }) {
    vi.mocked(getCourse).mockResolvedValue({ ...course, depth });
    vi.mocked(listLessons).mockResolvedValue([lessonRow("ready", content)]);
    vi.mocked(generateLesson).mockResolvedValue();
    renderReader();
    await screen.findByRole("heading", { level: 2, name: "Check yourself" });
    await answer(/Red/);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "yellow" } });
    const check = screen.getAllByRole("button", { name: "Check" }).at(-1);
    await act(async () => {
      if (check) fireEvent.click(check);
      await Promise.resolve();
    });
    expect(saveAttempt).toHaveBeenCalledWith(expect.objectContaining({ activityId: FILL_ID }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Submit assessment" }));
      await Promise.resolve();
    });
  }

  beforeEach(() => {
    vi.mocked(listSuggestionDismissals).mockResolvedValue([]);
    vi.mocked(generateRemedialLesson).mockResolvedValue("remedial-1");
    vi.mocked(dismissSuggestion).mockResolvedValue();
  });

  it("lists the weak objectives at depth 4 and creates nothing without Add lesson", async () => {
    vi.mocked(listObjectiveMastery).mockResolvedValue([weak("additive-colour", 0.3), weak("predict-mix", 0.2, 1)]);
    await submit(4);

    const region = await screen.findByRole("region", { name: "A suggestion" });
    expect(region).toHaveTextContent("You seem shaky on:");
    expect(region).toHaveTextContent("Explain how adding light from three emitters works");
    expect(region).not.toHaveTextContent("Predict the colour");
    expect(generateRemedialLesson).not.toHaveBeenCalled();
  });

  it("adds the lesson on Add lesson and then offers to open it", async () => {
    vi.mocked(listObjectiveMastery).mockResolvedValue([weak("additive-colour", 0.3)]);
    await submit(5);
    await screen.findByRole("region", { name: "A suggestion" });

    fireEvent.click(screen.getByRole("button", { name: "Add lesson" }));
    await screen.findByRole("status");
    expect(generateRemedialLesson).toHaveBeenCalledExactlyOnceWith("course-1", "lesson-1", ["additive-colour"]);
    act(() => {
      emit(progressedFor("remedial-1", "done"));
    });
    expect(screen.getByRole("link", { name: "Open review lesson" })).toHaveAttribute(
      "href",
      "/course/course-1/remedial-1",
    );
  });

  it("hides on Not now", async () => {
    vi.mocked(listObjectiveMastery).mockResolvedValue([weak("additive-colour", 0.3)]);
    await submit(4);
    await screen.findByRole("region", { name: "A suggestion" });
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    await waitFor(() => {
      expect(screen.queryByRole("region", { name: "A suggestion" })).not.toBeInTheDocument();
    });
    expect(dismissSuggestion).toHaveBeenCalledExactlyOnceWith("course-1", "additive-colour", 0.3);
  });

  it("applies a stored dismissal only while the mastery is unchanged", async () => {
    vi.mocked(listObjectiveMastery).mockResolvedValue([weak("additive-colour", 0.3)]);
    vi.mocked(listSuggestionDismissals).mockResolvedValue([{ objectiveKey: "additive-colour", mastery: 0.3 }]);
    await submit(4);
    await waitFor(() => {
      expect(listSuggestionDismissals).toHaveBeenCalled();
    });
    expect(screen.queryByRole("region", { name: "A suggestion" })).not.toBeInTheDocument();
  });

  it("shows the card again after the mastery changed", async () => {
    vi.mocked(listObjectiveMastery).mockResolvedValue([weak("additive-colour", 0.31)]);
    vi.mocked(listSuggestionDismissals).mockResolvedValue([{ objectiveKey: "additive-colour", mastery: 0.3 }]);
    await submit(4);
    expect(await screen.findByRole("region", { name: "A suggestion" })).toBeInTheDocument();
  });

  it("reads mastery only after the last answer's update has settled", async () => {
    let release: () => void = () => undefined;
    vi.mocked(setObjectiveMastery).mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    vi.mocked(listObjectiveMastery).mockResolvedValue([weak("additive-colour", 0.3)]);
    // The first answer's update is held, so the submit finds it unsettled.
    vi.mocked(getCourse).mockResolvedValue({ ...course, depth: 4 });
    vi.mocked(listLessons).mockResolvedValue([lessonRow("ready", { ...d3, objectives, blocks })]);
    renderReader();
    await screen.findByRole("heading", { level: 2, name: "Check yourself" });
    await answer(/Red/);
    await waitFor(() => {
      expect(setObjectiveMastery).toHaveBeenCalled();
    });
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "yellow" } });
    const check = screen.getAllByRole("button", { name: "Check" }).at(-1);
    await act(async () => {
      if (check) fireEvent.click(check);
      await Promise.resolve();
    });
    vi.mocked(listObjectiveMastery).mockClear();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Submit assessment" }));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    // Nothing read for the card yet: the queue still holds the update. (Its own reads are from the queue.)
    expect(screen.queryByRole("region", { name: "A suggestion" })).not.toBeInTheDocument();

    for (let i = 0; i < 4; i++) {
      await act(async () => {
        release();
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }
    expect(await screen.findByRole("region", { name: "A suggestion" })).toBeInTheDocument();
  });

  it("offers only Help me with this at depth 3, after a failed assessment", async () => {
    vi.mocked(listObjectiveMastery).mockResolvedValue([weak("additive-colour", 0.3, 1)]);
    await submit(3);

    expect(screen.queryByRole("region", { name: "A suggestion" })).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "Help me with this" }));
    expect(await screen.findByRole("region", { name: "A suggestion" })).toBeInTheDocument();
    expect(generateRemedialLesson).not.toHaveBeenCalled();
  });

  it("shows nothing at depth 2", async () => {
    vi.mocked(listObjectiveMastery).mockResolvedValue([weak("additive-colour", 0.3)]);
    await submit(2);

    expect(screen.queryByRole("button", { name: "Help me with this" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "A suggestion" })).not.toBeInTheDocument();
  });

  it("shows no card when nothing is weak", async () => {
    vi.mocked(listObjectiveMastery).mockResolvedValue([weak("additive-colour", 0.9)]);
    await submit(4);
    await waitFor(() => {
      expect(listSuggestionDismissals).toHaveBeenCalled();
    });
    expect(screen.queryByRole("region", { name: "A suggestion" })).not.toBeInTheDocument();
  });
});
