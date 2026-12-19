// The lesson reader (spec: Product Type » Screens and navigation). It follows a lesson that is still being
// generated, saves and restores attempts, and updates mastery.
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
import { getPlugin } from "../activities/registry";
import {
  getCourse,
  getDraft,
  getLesson,
  listActivities,
  listAttempts,
  listLessons,
  listObjectiveMastery,
  listSuggestionDismissals,
  saveAttempt,
  saveDraft,
  touchCourseOpened,
  updateAttemptResult,
} from "../ipc/db";
import { generateLesson, onProgress, type GenerationProgress } from "../ipc/gen";
import { createGradeContext } from "../ipc/grading";
import { attachProjectFile, listLessonMedia, onMediaUpdated, retryMedia } from "../ipc/media";
import { setCourseReviewEnabled } from "../ipc/review";
import type { Activity, Attempt, Course as CourseRow, Draft, Lesson, Media } from "../ipc/types";
import type { ActivityTake, AssessmentItem } from "../lesson/AssessmentBlock";
import { DEPTH_LEVELS } from "../depth/levels";
import { LessonView } from "../lesson/LessonView";
import { SuggestionCard } from "../lesson/SuggestionCard";
import { NarrationBar } from "../lesson/NarrationBar";
import { useReadingTime } from "../lesson/useReadingTime";
import { useLessonMedia } from "../lesson/useLessonMedia";
import { useNarration } from "../lesson/useNarration";
import { useShortcut } from "../keyboard/useShortcut";
import {
  coursePlanSchemaForDepth,
  lessonSchemaForDepth,
  type Block,
  type Lesson as LessonContent,
} from "../lesson/schema";
import { passed } from "../progress/assessment";
import { isGraded, masterySettled, recordMasteryEvidence } from "../progress/mastery";
import { weakObjectives, type WeakObjective } from "../progress/suggest";
import { seedFromAttempts, seedReviewCards } from "../review/seed";
import { en } from "../strings/en";
import { CourseOutline } from "./CourseOutline";

const t = en.course;

interface SavedActivity {
  row: Activity;
  attempts: Attempt[]; // first to latest
  draft: Draft | null;
}

type Shown =
  | { kind: "planning" }
  | { kind: "generating" }
  | { kind: "failed" }
  | { kind: "unreadable" }
  | {
      kind: "ready";
      lessonId: string;
      content: LessonContent;
      activities: Map<string, SavedActivity>;
      gradeContext: GradeContext;
    };

type AssessmentBlockData = Extract<Block, { kind: "assessment" }>;

/** What the reader offers after a submitted assessment: the Suggestion card, or at depth 3 a link to it. */
interface Offer {
  /** Names the submission, so that a card of an older submit is never kept. */
  id: number;
  helpOf?: AssessmentBlockData;
  objectives?: WeakObjective[];
}

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function Course() {
  const { courseId = "", lessonId } = useParams();
  // The outline is outside the key, so that moving between lessons does not remount it.
  return (
    <div style={{ display: "flex", gap: "1.5rem", alignItems: "flex-start" }}>
      <CourseOutline courseId={courseId} currentLessonId={lessonId} />
      {/* Keyed so that another course or lesson starts with fresh state. */}
      <Reader key={`${courseId}/${lessonId ?? ""}`} courseId={courseId} lessonId={lessonId} />
    </div>
  );
}

/** What to show for a lesson row, with its activities and their attempts once it can be read. */
async function readLesson(lesson: Lesson, depth: DepthLevel, gradeContext: GradeContext): Promise<Shown> {
  if (lesson.status === "pending" || lesson.status === "generating") return { kind: "generating" };
  if (lesson.status === "failed") return { kind: "failed" };

  // A remedial lesson is a short depth-3 lesson in any course.
  const parsed = lessonSchemaForDepth(lesson.kind === "remedial" ? 3 : depth).safeParse(lesson.contentJson);
  if (!parsed.success) return { kind: "unreadable" };
  const saved = await Promise.all(
    (await listActivities(lesson.id)).map(async (row) => {
      const [attempts, draft] = await Promise.all([listAttempts(row.id), getDraft(row.id)]);
      return { row, attempts, draft };
    }),
  );
  const activities = new Map(saved.map((activity) => [activity.row.key, activity]));
  return { kind: "ready", lessonId: lesson.id, content: parsed.data, activities, gradeContext };
}

function Reader({ courseId, lessonId }: { courseId: string; lessonId: string | undefined }) {
  const [shown, setShown] = useState<Shown>();
  const [progress, setProgress] = useState<GenerationProgress>();
  const [loadFailure, setLoadFailure] = useState<string>();
  const [saveFailure, setSaveFailure] = useState<string>();
  const [reviewFailure, setReviewFailure] = useState<string>();
  const [course, setCourse] = useState<CourseRow>();
  const [media, setMedia] = useState<ReadonlyMap<number, Media>>(new Map());
  // Also in a ref: an answer still being graded must see a review toggle made in the meantime.
  const courseRef = useRef<CourseRow>();
  const [offer, setOffer] = useState<Offer>();
  const submissions = useRef(0);

  function updateCourse(next: CourseRow) {
    courseRef.current = next;
    setCourse(next);
  }

  useEffect(() => {
    let ignore = false; // StrictMode runs this twice: the first run's results are dropped
    let unlisten: (() => void) | undefined;
    let mediaUnlisten: (() => void) | undefined;
    let planning = false; // a depth-4/5 course whose plan is not made yet
    let target: { lessonId: string; depth: DepthLevel } | undefined;
    const gradeContext = createGradeContext();

    // Subscribe before loading, so that no event falls between the two.
    let queue = onProgress((event) => {
      if (ignore || event.courseId !== courseId) return;
      // The plan's `done` is not the lesson's: showing it would read "done (100%)" over a lesson still to write.
      if (!(event.phase === "done" && event.lessonId === undefined)) setProgress(event);
      const changed = event.lessonId;
      const ended = event.phase === "done" || event.phase === "failed";
      if (ended && changed !== undefined) enqueue(() => refresh(changed));
      // The course plan is made: its first lesson exists now. A failed plan leaves nothing to open.
      else if (event.phase === "done" && planning) enqueue(open);
      else if (event.phase === "failed")
        setShown((current) => (current?.kind === "planning" ? { kind: "failed" } : current));
    }).then((stop) => {
      if (ignore) stop();
      else unlisten = stop;
    });

    // The media event is apart from gen://progress: that one reloads the lesson. Rows of another lesson are ignored.
    const mediaListening = onMediaUpdated((row) => {
      if (ignore || row.lessonId === null || row.blockIndex === null || row.lessonId !== target?.lessonId) return;
      const { blockIndex } = row;
      setMedia((current) => new Map(current).set(blockIndex, row));
    }).then((stop) => {
      if (ignore) stop();
      else mediaUnlisten = stop;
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
      // After the text is shown: a pending image never holds the lesson back.
      if (next.kind === "ready") {
        // A reloaded lesson may place its images elsewhere, so rows of the old text must not linger.
        setMedia(new Map());
        await loadMedia(lesson.id);
      }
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
      const planned = course.depth === 4 || course.depth === 5;
      if (!lesson && lessonId === undefined && planned) {
        // The plan makes the lessons; a `done` event without a lesson id opens the first one.
        planning = course.status !== "failed";
        if (!ignore) setShown({ kind: course.status === "failed" ? "failed" : "planning" });
        return;
      }
      if (!lesson) throw new Error(t.noSuchLesson);
      planning = false;
      target = { lessonId: lesson.id, depth: course.depth as DepthLevel };
      await show(lesson, target.depth);
      // Depths 4 and 5 write each lesson when it is opened; the backend returns at once.
      if (planned && !ignore) await generateLesson(lesson.id);
    }

    /** Rows from events win over the list, because every change emits an event. */
    async function loadMedia(forLesson: string) {
      await mediaListening;
      let rows: Media[];
      try {
        rows = await listLessonMedia(forLesson);
      } catch (error) {
        // Images are extra: the lesson stays readable without them.
        console.error("list_lesson_media failed", error);
        return;
      }
      if (ignore) return;
      setMedia((current) => {
        const next = new Map(current);
        for (const row of rows) if (row.blockIndex !== null && !next.has(row.blockIndex)) next.set(row.blockIndex, row);
        return next;
      });
    }

    async function refresh(changedLessonId: string) {
      if (target?.lessonId !== changedLessonId) return;
      await show(await getLesson(changedLessonId), target.depth);
    }

    enqueue(open);

    return () => {
      ignore = true;
      unlisten?.();
      mediaUnlisten?.();
      gradeContext.labs.dispose();
    };
  }, [courseId, lessonId]);

  useReadingTime(shown?.kind === "ready" ? shown.lessonId : undefined);
  const narrationMedia = useLessonMedia(shown?.kind === "ready" ? shown.lessonId : undefined);
  const narration = useNarration(narrationMedia);
  useShortcut(
    "narration",
    narration.toggle,
    narration.rows.some((row) => row.status !== "failed"),
  );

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
      setSaveFailure(t.saveFailed(errorMessage(error)));
      return;
    }
    // Only a stored answer counts, so the score matches the one a reopened lesson shows.
    take?.onAttempt(result);
    // Review cards come first, so a failed mastery update never skips them.
    await addToReview(async (current) => {
      await seedReviewCards(current, envelope.activityId, result);
    });
    if (isGraded(result.outcome)) {
      try {
        await recordMasteryEvidence(courseId, objectiveKeys, result.score);
      } catch (error) {
        setSaveFailure(t.progressFailed(errorMessage(error)));
      }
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

  /** The objectives to suggest a review for, read once the last answer's mastery update has landed. */
  async function suggestFor(
    course: CourseRow,
    content: LessonContent,
    block: AssessmentBlockData,
    helpRequested: boolean,
  ): Promise<WeakObjective[]> {
    await masterySettled();
    const [rows, dismissals] = await Promise.all([
      listObjectiveMastery(course.id),
      listSuggestionDismissals(course.id),
    ]);
    const texts = new Map<string, string>();
    // The lesson's own wording wins over the plan's.
    if (course.depth === 4 || course.depth === 5) {
      const plan = coursePlanSchemaForDepth(course.depth).safeParse(course.planJson);
      if (plan.success) for (const { key, text } of plan.data.objectives) texts.set(key, text);
    }
    for (const { key, text } of content.objectives) texts.set(key, text);
    return weakObjectives(rows, dismissals, {
      assessmentObjectiveKeys: [...new Set(block.activities.flatMap((activity) => activity.objectiveKeys))],
      helpRequested,
      texts,
    });
  }

  function assessmentSubmitted(content: LessonContent, block: AssessmentBlockData, score: number) {
    const current = courseRef.current;
    submissions.current += 1;
    const id = submissions.current;
    setOffer(undefined);
    if (!current) return;
    const adaptive = DEPTH_LEVELS[current.depth as DepthLevel].adaptive;
    // Depth 3 only offers help after a fail; the other depths show nothing.
    if (!adaptive) {
      if (current.depth === 3 && !passed(score, block.passThreshold)) setOffer({ id, helpOf: block });
      return;
    }
    suggestFor(current, content, block, false)
      .then((objectives) => {
        if (submissions.current === id && objectives.length > 0) setOffer({ id, objectives });
      })
      .catch((error: unknown) => {
        console.error("the suggestion could not be worked out", error);
      });
  }

  function requestHelp(content: LessonContent, offered: Offer) {
    const current = courseRef.current;
    if (!current || !offered.helpOf) return;
    suggestFor(current, content, offered.helpOf, true)
      .then((objectives) => {
        if (submissions.current === offered.id && objectives.length > 0) setOffer({ id: offered.id, objectives });
      })
      .catch((error: unknown) => {
        console.error("the suggestion could not be worked out", error);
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

  function retryImage(row: Media) {
    const { blockIndex } = row;
    if (blockIndex === null) return;
    // The backend only announces the end of the run, so show "pending" now: no second click starts a second paid run.
    setMedia((current) => new Map(current).set(blockIndex, { ...row, status: "pending", failure: null }));
    retryMedia(row.id).catch((error: unknown) => {
      console.error("retry_media failed", error);
      setMedia((current) => new Map(current).set(blockIndex, row));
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
      setSaveFailure(t.saveFailed(errorMessage(error)));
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
    const { row, attempts, draft } = saved;
    // A retaken card starts in answering mode, with nothing carried over.
    const retaken = take !== undefined && take.take > 0;
    const last = retaken ? undefined : attempts.at(-1);
    // The backend saved the validated activity; the card parses it again with the plugin's schema.
    const content = row.contentJson as ActivityContentBase<string>;
    return (
      <ActivityCard
        activityId={row.id}
        content={content}
        priorAttemptCount={attempts.length + (take?.attemptsThisSession ?? 0)}
        // resultJson is the GradeResult this app wrote.
        priorRawScores={retaken ? [] : attempts.map((attempt) => (attempt.resultJson as GradeResult).rawScore)}
        lastAttempt={
          // resultJson is the GradeResult this app wrote.
          last && { response: last.responseJson, result: last.resultJson as GradeResult, hintsUsed: last.hintsUsed }
        }
        // A retaken card starts fresh, as it does for `last`.
        draft={retaken ? undefined : draft?.responseJson}
        onSaveDraft={async (response) => {
          await saveDraft(row.id, response);
        }}
        gradeContext={gradeContext}
        pickFile={() => attachProjectFile(row.id)}
        askConfidence={false} // PLACEHOLDER: the spec names no setting for the confidence prompt
        onAttempt={(envelope, result) => save(content.objectiveKeys, envelope, result, take)}
        onOverride={(attemptNumber, result) => saveOverride(row.id, attemptNumber, result)}
      />
    );
  }

  return (
    <main>
      {loadFailure !== undefined && <p role="alert">{t.openFailed(loadFailure)}</p>}
      {loadFailure === undefined && shown === undefined && <p role="status">{t.opening}</p>}
      {shown?.kind === "planning" && <p role="status">{t.planning}</p>}
      {shown?.kind === "generating" && (
        <p role="status">{progress ? t.generatingPhase(progress.phase, progress.pct) : t.generating}</p>
      )}
      {shown?.kind === "failed" && (
        <p role="alert">
          {t.generationFailed}
          {progress?.phase === "failed" && ` ${progress.message}`}
        </p>
      )}
      {shown?.kind === "unreadable" && <p role="alert">{t.unreadable}</p>}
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
                {t.addToReview}
              </label>
            </header>
          )}
          {saveFailure !== undefined && <p role="alert">{t.saveFailed(saveFailure)}</p>}
          {reviewFailure !== undefined && <p role="alert">{t.reviewFailed(reviewFailure)}</p>}
          <LessonView
            lesson={shown.content}
            renderActivity={(activity, take) => renderActivity(activity, shown.activities, shown.gradeContext, take)}
            assessmentItem={(activity) => assessmentItem(activity, shown.activities)}
            media={media}
            onRetryMedia={retryImage}
            activeBlockIndex={narration.activeBlockIndex}
            onAssessmentSubmitted={(block, score) => {
              assessmentSubmitted(shown.content, block, score);
            }}
          />
          {offer?.objectives && (
            <SuggestionCard
              key={offer.id}
              courseId={courseId}
              lessonId={shown.lessonId}
              objectives={offer.objectives}
              onDismissed={() => {
                setOffer(undefined);
              }}
            />
          )}
          {offer?.helpOf && !offer.objectives && (
            <p>
              <button
                type="button"
                onClick={() => {
                  requestHelp(shown.content, offer);
                }}
              >
                {en.suggestion.help}
              </button>
            </p>
          )}
          <NarrationBar lessonId={shown.lessonId} narration={narration} />
        </>
      )}
    </main>
  );
}
