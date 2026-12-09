// The lesson reader (spec: Product Type » Screens and navigation). It follows a lesson that is still being
// generated, saves and restores attempts, and updates mastery.
import { useEffect, useState } from "react";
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
import { getPlugin } from "../activities/registry";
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
import type { Activity, Attempt, Lesson } from "../ipc/types";
import type { ActivityTake, AssessmentItem } from "../lesson/AssessmentBlock";
import { LessonView } from "../lesson/LessonView";
import { lessonSchemaForDepth, type Lesson as LessonContent } from "../lesson/schema";
import { isGraded, recordMasteryEvidence } from "../progress/mastery";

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

  useEffect(() => {
    let ignore = false; // StrictMode runs this twice: the first run's results are dropped
    let unlisten: (() => void) | undefined;
    let target: { lessonId: string; depth: DepthLevel } | undefined;
    const gradeContext = createGradeContext();

    // Subscribe before loading, so that no event falls between the two.
    let queue = onProgress((event) => {
      if (ignore || event.courseId !== courseId) return;
      setProgress(event);
      if (event.phase === "done" || event.phase === "failed") enqueue(() => refresh(event.lessonId));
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

  /** Saves the attempt, then counts it in its assessment's take and towards its objectives' mastery. */
  async function save(
    objectiveKeys: string[],
    envelope: AttemptEnvelope<unknown>,
    result: GradeResult,
    take?: ActivityTake,
  ) {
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
      setSaveFailure(`Your answer could not be saved: ${errorMessage(error)}`);
      return;
    }
    // Only a stored answer counts, so the score matches the one a reopened lesson shows.
    take?.onAttempt(result);
    if (!isGraded(result.outcome)) return;
    try {
      await recordMasteryEvidence(courseId, objectiveKeys, result.score);
    } catch (error) {
      setSaveFailure(`Your progress could not be updated: ${errorMessage(error)}`);
    }
  }

  /** Undefined for an item that renders as unsupported: it has no row, or its content does not parse. */
  function assessmentItem(
    activity: ActivityContentBase<string>,
    activities: Map<string, SavedActivity>,
  ): AssessmentItem | undefined {
    const saved = activities.get(activity.key);
    if (!saved) return undefined;
    const content = saved.row.contentJson as ActivityContentBase<string>;
    const parsed = getPlugin(content.type)?.contentSchema.safeParse(content);
    if (!parsed?.success) return undefined;
    const last = saved.attempts.at(-1);
    return {
      activityId: saved.row.id,
      points: parsed.data.points,
      // outcome is the one this app wrote.
      lastAttempt: last && { score: last.score, outcome: last.outcome as GradeResult["outcome"] },
    };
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
      setSaveFailure(`Your answer could not be saved: ${errorMessage(error)}`);
    }
  }

  function renderActivity(
    activity: ActivityContentBase<string>,
    activities: Map<string, SavedActivity>,
    gradeContext: GradeContext,
    take?: ActivityTake,
  ) {
    const saved = activities.get(activity.key);
    if (!saved) return <UnknownActivity prompt={activity.prompt} explanation={activity.explanation} />;
    const { row, attempts } = saved;
    // A retaken card starts in answering mode.
    const last = take === undefined || take.take === 0 ? attempts.at(-1) : undefined;
    // The backend saved the validated activity; the card parses it again with the plugin's schema.
    const content = row.contentJson as ActivityContentBase<string>;
    return (
      <ActivityCard
        activityId={row.id}
        content={content}
        priorAttemptCount={attempts.length + (take?.attemptsThisSession ?? 0)}
        lastAttempt={
          // resultJson is the GradeResult this app wrote.
          last && { response: last.responseJson, result: last.resultJson as GradeResult, hintsUsed: last.hintsUsed }
        }
        gradeContext={gradeContext}
        askConfidence={false} // PLACEHOLDER: the spec names no setting for the confidence prompt
        onAttempt={(envelope, result) => save(content.objectiveKeys, envelope, result, take)}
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
          {saveFailure !== undefined && <p role="alert">{saveFailure}</p>}
          <LessonView
            lesson={shown.content}
            renderActivity={(activity, take) => renderActivity(activity, shown.activities, shown.gradeContext, take)}
            assessmentItem={(activity) => assessmentItem(activity, shown.activities)}
          />
        </>
      )}
    </main>
  );
}
