// A depth-1 quick answer (spec: Product Type » Screens and navigation): the text streams in while it is
// written, then the saved lesson is shown, and Go deeper starts the same question at another depth.
import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router";
import type { DepthLevel } from "../activities/core/types";
import { DEPTH_LEVELS } from "../depth/levels";
import { getCourse, getLesson, listLessons, touchCourseOpened } from "../ipc/db";
import { GENERATABLE_DEPTHS, onProgress, onQuickText, startGeneration } from "../ipc/gen";
import type { Course, Media } from "../ipc/types";
import { LessonView } from "../lesson/LessonView";
import { Markdown } from "../lesson/Markdown";
import { lessonSchemaForDepth, type Lesson as LessonContent } from "../lesson/schema";
import { en } from "../strings/en";
import { courseRoute } from "./courseRoute";

const t = en.quickAnswer;

/** A quick answer asks for no media, so it has no rows to show or retry. */
const NO_MEDIA: ReadonlyMap<number, Media> = new Map();

/** The depths Go deeper offers: every one above 1. */
const DEEPER_DEPTHS: readonly DepthLevel[] = [2, 3, 4, 5];

type Shown =
  | { kind: "writing" }
  | { kind: "failed"; message: string }
  | { kind: "unreadable" }
  | { kind: "ready"; content: LessonContent };

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function QuickAnswer() {
  const { courseId = "" } = useParams();
  // Keyed so that another answer starts with fresh state.
  return <Answer key={courseId} courseId={courseId} />;
}

/** What to show for a lesson row, or `writing` while it is still being written. */
function readLesson(status: string, contentJson: unknown): Shown {
  if (status === "pending" || status === "generating") return { kind: "writing" };
  if (status === "failed") return { kind: "failed", message: t.failedNoReason };
  const parsed = lessonSchemaForDepth(1).safeParse(contentJson);
  return parsed.success ? { kind: "ready", content: parsed.data } : { kind: "unreadable" };
}

function Answer({ courseId }: { courseId: string }) {
  const navigate = useNavigate();
  const [course, setCourse] = useState<Course>();
  const [shown, setShown] = useState<Shown>();
  const [text, setText] = useState("");
  const [loadFailure, setLoadFailure] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [deeperFailure, setDeeperFailure] = useState<string>();

  useEffect(() => {
    let ignore = false; // StrictMode runs this twice: the first run's results are dropped
    const unlisteners: (() => void)[] = [];
    let queue = Promise.resolve();

    /** Loads run one after another, so that an older one never overwrites a newer one. */
    function enqueue(load: () => Promise<void>) {
      queue = queue.then(load).catch((error: unknown) => {
        if (!ignore) setLoadFailure(errorMessage(error));
      });
    }

    function keep(stop: () => void) {
      if (ignore) stop();
      else unlisteners.push(stop);
    }

    async function show(lessonId: string) {
      const lesson = await getLesson(lessonId);
      if (!ignore) setShown(readLesson(lesson.status, lesson.contentJson));
    }

    // Subscribe before loading, so that no event falls between the two.
    const subscribed = Promise.all([
      onQuickText((event) => {
        if (!ignore && event.courseId === courseId) setText(event.text);
      }).then(keep),
      onProgress((event) => {
        if (ignore || event.courseId !== courseId) return;
        if (event.phase === "failed") {
          setShown({ kind: "failed", message: event.message });
        } else if (event.phase === "done" && event.lessonId !== undefined) {
          const done = event.lessonId;
          enqueue(() => show(done));
        }
      }).then(keep),
    ]);

    enqueue(async () => {
      await subscribed;
      const found = await getCourse(courseId);
      if (!ignore) setCourse(found);
      // Only orders the recent courses, so a failure does not keep the learner from reading.
      touchCourseOpened(courseId).catch((error: unknown) => {
        console.error("touch_course_opened failed", error);
      });
      const [lesson] = await listLessons(courseId);
      if (lesson && !ignore) setShown((current) => current ?? readLesson(lesson.status, lesson.contentJson));
    });

    return () => {
      ignore = true;
      unlisteners.forEach((stop) => {
        stop();
      });
    };
  }, [courseId]);

  async function goDeeper(depth: DepthLevel) {
    if (!course || busy) return;
    setBusy(true);
    setDeeperFailure(undefined);
    try {
      const newId = await startGeneration(course.query, depth);
      await navigate(courseRoute(newId, depth));
    } catch (error) {
      setDeeperFailure(t.deeperFailed(errorMessage(error)));
      setBusy(false);
    }
  }

  return (
    <main>
      {loadFailure !== undefined && <p role="alert">{t.openFailed(loadFailure)}</p>}
      {loadFailure === undefined && shown === undefined && <p role="status">{t.opening}</p>}
      {shown?.kind === "writing" &&
        (text === "" ? (
          <p role="status">{t.writing}</p>
        ) : (
          <article className="lesson">
            <Markdown text={text} />
          </article>
        ))}
      {shown?.kind === "failed" && <p role="alert">{t.failed(shown.message)}</p>}
      {shown?.kind === "unreadable" && <p role="alert">{t.unreadable}</p>}
      {shown?.kind === "ready" && (
        <LessonView
          lesson={shown.content}
          renderActivity={() => null}
          assessmentItem={() => undefined}
          media={NO_MEDIA}
          onRetryMedia={() => undefined}
        />
      )}
      <section aria-labelledby="go-deeper">
        <h2 id="go-deeper">{t.deeperHeading}</h2>
        {DEEPER_DEPTHS.map((depth) => {
          const available = GENERATABLE_DEPTHS.includes(depth);
          return (
            <button
              key={depth}
              type="button"
              disabled={!available || course === undefined || busy}
              onClick={() => {
                void goDeeper(depth);
              }}
            >
              {t.deeper(DEPTH_LEVELS[depth].name)}
              {!available && t.comingLater}
            </button>
          );
        })}
        {deeperFailure !== undefined && <p role="alert">{deeperFailure}</p>}
      </section>
    </main>
  );
}
