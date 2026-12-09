// The lesson reader (spec: Product Type » Screens and navigation). It follows a lesson that is still being
// generated, and saves and restores attempts.
import { useEffect, useRef, useState } from "react";
import { useParams } from "react-router";
import { ActivityCard } from "../activities/core/ActivityCard";
import type {
  ActivityContentBase,
  AttemptEnvelope,
  DepthLevel,
  GradeContext,
  GradeResult,
} from "../activities/core/types";
import { UnknownActivity } from "../activities/core/UnknownActivity";
import {
  getCourse,
  getLesson,
  listActivities,
  listAttempts,
  listLessons,
  saveAttempt,
  touchCourseOpened,
  updateAttemptResult,
} from "../ipc/db";
import { onProgress, type GenerationProgress } from "../ipc/gen";
import { createGradeContext } from "../ipc/grading";
import { setCourseReviewEnabled } from "../ipc/review";
import type { Activity, Attempt, Course as CourseRow, Lesson } from "../ipc/types";
import { LessonView } from "../lesson/LessonView";
import { lessonSchemaForDepth, type Lesson as LessonContent } from "../lesson/schema";
import { seedFromAttempts, seedReviewCards } from "../review/seed";

interface SavedActivity {
  row: Activity;
  attempts: Attempt[]; // first to latest
}

type Shown =
  | { kind: "generating" }
  | { kind: "failed" }
  | { kind: "unreadable" }
  | { kind: "ready"; content: LessonContent; activities: Map<string, SavedActivity>; gradeContext: GradeContext };

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function Course() {
  const { courseId = "", lessonId } = useParams();
  // Keyed so that another course or lesson starts with fresh state.
  return <Reader key={`${courseId}/${lessonId ?? ""}`} courseId={courseId} lessonId={lessonId} />;
}

/** What to show for a lesson row, with its activities and their attempts once it can be read. */
async function readLesson(lesson: Lesson, depth: DepthLevel, gradeContext: GradeContext): Promise<Shown> {
  if (lesson.status === "pending" || lesson.status === "generating") return { kind: "generating" };
  if (lesson.status === "failed") return { kind: "failed" };

  const parsed = lessonSchemaForDepth(depth).safeParse(lesson.contentJson);
  if (!parsed.success) return { kind: "unreadable" };
  const saved = await Promise.all(
    (await listActivities(lesson.id)).map(async (row) => ({ row, attempts: await listAttempts(row.id) })),
  );
  const activities = new Map(saved.map((activity) => [activity.row.key, activity]));
  return { kind: "ready", content: parsed.data, activities, gradeContext };
}

function Reader({ courseId, lessonId }: { courseId: string; lessonId: string | undefined }) {
  const [shown, setShown] = useState<Shown>();
  const [progress, setProgress] = useState<GenerationProgress>();
  const [loadFailure, setLoadFailure] = useState<string>();
  const [saveFailure, setSaveFailure] = useState<string>();
  const [reviewFailure, setReviewFailure] = useState<string>();
  const [course, setCourse] = useState<CourseRow>();
  // Also in a ref: an answer still being graded must see a review toggle made in the meantime.
  const courseRef = useRef<CourseRow>();

  function updateCourse(next: CourseRow) {
    courseRef.current = next;
    setCourse(next);
  }

  useEffect(() => {
    let ignore = false; // StrictMode runs this twice: the first run's results are dropped
    let unlisten: (() => void) | undefined;
    let target: { lessonId: string; depth: DepthLevel } | undefined;
    const gradeContext = createGradeContext();

    // Subscribe before loading, so that no event falls between the two.
    let queue = onProgress((event) => {
      if (ignore || event.courseId !== courseId) return;
      setProgress(event);
      const changed = event.lessonId;
      const ended = event.phase === "done" || event.phase === "failed";
      if (ended && changed !== undefined) enqueue(() => refresh(changed));
    }).then((stop) => {
      if (ignore) stop();
      else unlisten = stop;
    });

    /** Loads run one after another, so that an older one never overwrites a newer one. */
    function enqueue(load: () => Promise<void>) {
      queue = queue.then(load).catch((error: unknown) => {
        if (!ignore) setLoadFailure(errorMessage(error));
      });
    }

    async function show(lesson: Lesson, depth: DepthLevel) {
      const next = await readLesson(lesson, depth, gradeContext);
      if (!ignore) setShown(next);
    }

    async function open() {
      const course = await getCourse(courseId);
      if (!ignore) updateCourse(course);
      // Only orders the recent courses, so a failure does not keep the learner from reading.
      touchCourseOpened(courseId).catch((error: unknown) => {
        console.error("touch_course_opened failed", error);
      });
      const lessons = await listLessons(courseId);
      const lesson = lessonId === undefined ? lessons[0] : lessons.find(({ id }) => id === lessonId);
      if (!lesson) throw new Error("the course has no such lesson");
      target = { lessonId: lesson.id, depth: course.depth as DepthLevel };
      await show(lesson, target.depth);
    }

    async function refresh(changedLessonId: string) {
      if (target?.lessonId !== changedLessonId) return;
      await show(await getLesson(changedLessonId), target.depth);
    }

    enqueue(open);

    return () => {
      ignore = true;
      unlisten?.();
      gradeContext.labs.dispose();
    };
  }, [courseId, lessonId]);

  async function save(envelope: AttemptEnvelope<unknown>, result: GradeResult) {
    setSaveFailure(undefined);
    try {
      await saveAttempt({
        activityId: envelope.activityId,
        responseJson: envelope.response,
        hintsUsed: envelope.hintsUsed,
        confidence: envelope.confidence ?? null,
        startedAt: envelope.startedAt,
        submittedAt: envelope.submittedAt,
        resultJson: result,
        score: result.score,
        outcome: result.outcome,
      });
    } catch (error) {
      setSaveFailure(errorMessage(error));
      return;
    }
    await addToReview(async (current) => {
      await seedReviewCards(current, envelope.activityId, result);
    });
  }

  /** Runs a step that adds review cards, reporting its failure apart from the answer's. */
  async function addToReview(step: (current: CourseRow) => Promise<void>) {
    setReviewFailure(undefined);
    try {
      if (courseRef.current) await step(courseRef.current);
    } catch (error) {
      setReviewFailure(errorMessage(error));
    }
  }

  /** Turning review on also adds the cards for the answers this lesson already has. */
  async function toggleReview(enabled: boolean, activities: Map<string, SavedActivity>) {
    await addToReview(async (current) => {
      await setCourseReviewEnabled(current.id, enabled);
      const next = { ...current, reviewEnabled: enabled };
      updateCourse(next);
      if (!enabled) return;
      await Promise.all(
        // Read again: the attempts loaded with the lesson miss those made since.
        [...activities.values()].map(async ({ row }) => {
          await seedFromAttempts(next, row.id, await listAttempts(row.id));
        }),
      );
    });
  }

  async function saveOverride(activityId: string, attemptNumber: number, result: GradeResult) {
    setSaveFailure(undefined);
    try {
      await updateAttemptResult(activityId, attemptNumber, {
        resultJson: result,
        score: result.score,
        outcome: result.outcome,
      });
    } catch (error) {
      setSaveFailure(errorMessage(error));
    }
  }

  function renderActivity(
    activity: ActivityContentBase<string>,
    activities: Map<string, SavedActivity>,
    gradeContext: GradeContext,
  ) {
    const saved = activities.get(activity.key);
    if (!saved) return <UnknownActivity prompt={activity.prompt} explanation={activity.explanation} />;
    const { row, attempts } = saved;
    const last = attempts.at(-1);
    return (
      <ActivityCard
        activityId={row.id}
        // The backend saved the validated activity; the card parses it again with the plugin's schema.
        content={row.contentJson as ActivityContentBase<string>}
        priorAttemptCount={attempts.length}
        lastAttempt={
          // resultJson is the GradeResult this app wrote.
          last && { response: last.responseJson, result: last.resultJson as GradeResult, hintsUsed: last.hintsUsed }
        }
        gradeContext={gradeContext}
        askConfidence={false} // PLACEHOLDER: the spec names no setting for the confidence prompt
        onAttempt={save}
        onOverride={(attemptNumber, result) => saveOverride(row.id, attemptNumber, result)}
      />
    );
  }

  return (
    <main>
      {loadFailure !== undefined && <p role="alert">The course could not be opened: {loadFailure}</p>}
      {loadFailure === undefined && shown === undefined && <p role="status">Opening the course…</p>}
      {shown?.kind === "generating" && (
        <p role="status">
          {progress ? `Generating the lesson: ${progress.phase} (${String(progress.pct)}%)` : "Generating the lesson…"}
        </p>
      )}
      {shown?.kind === "failed" && (
        <p role="alert">The lesson could not be generated.{progress?.phase === "failed" && ` ${progress.message}`}</p>
      )}
      {shown?.kind === "unreadable" && <p role="alert">This lesson cannot be shown</p>}
      {shown?.kind === "ready" && (
        <>
          {/* Depths 4 and 5 have review on from the start, and depth 1 never has it. */}
          {(course?.depth === 2 || course?.depth === 3) && (
            <header>
              <label>
                <input
                  type="checkbox"
                  checked={course.reviewEnabled}
                  onChange={(event) => void toggleReview(event.target.checked, shown.activities)}
                />{" "}
                Add to review
              </label>
            </header>
          )}
          {saveFailure !== undefined && <p role="alert">Your answer could not be saved: {saveFailure}</p>}
          {reviewFailure !== undefined && <p role="alert">Add to review failed: {reviewFailure}</p>}
          <LessonView
            lesson={shown.content}
            renderActivity={(activity) => renderActivity(activity, shown.activities, shown.gradeContext)}
          />
        </>
      )}
    </main>
  );
}
