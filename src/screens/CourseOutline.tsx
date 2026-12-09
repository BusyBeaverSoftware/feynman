// The outline beside the reader of a depth-4/5 course (spec: Product Type » Screens and navigation): every
// lesson with its generation status, a Retry for a failed one, and Ctrl+] / Ctrl+[ to move between lessons.
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import { getCourse, listLessons } from "../ipc/db";
import { generateLesson, onProgress } from "../ipc/gen";
import type { Lesson } from "../ipc/types";
import { useShortcut } from "../keyboard/useShortcut";
import { coursePlanSchemaForDepth } from "../lesson/schema";
import { en } from "../strings/en";

const t = en.outline;

/** The ARIA token for the lesson on show; not text for the learner. */
const CURRENT = "page";

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The module titles of the plan, by module index; empty when the plan is missing or does not parse. */
function moduleTitles(depth: 4 | 5, planJson: unknown): string[] {
  const parsed = coursePlanSchemaForDepth(depth).safeParse(planJson);
  return parsed.success ? parsed.data.modules.map(({ title }) => title) : [];
}

export function CourseOutline({
  courseId,
  currentLessonId,
}: {
  courseId: string;
  currentLessonId: string | undefined;
}) {
  const [depth, setDepth] = useState<number>();
  const [titles, setTitles] = useState<string[]>([]);
  const [lessons, setLessons] = useState<Lesson[]>([]);
  const [retryFailure, setRetryFailure] = useState<string>();
  const navigate = useNavigate();

  useEffect(() => {
    let ignore = false; // StrictMode runs this twice: the first run's results are dropped
    let unlisten: (() => void) | undefined;
    let planned = false;

    // Subscribe before loading, so that no event falls between the two.
    let queue = onProgress((event) => {
      // A plan's `done` has no lesson id and means that the lessons exist now, so any event of the course reloads.
      if (!ignore && planned && event.courseId === courseId) enqueue(reload);
    }).then((stop) => {
      if (ignore) stop();
      else unlisten = stop;
    });

    /** Loads run one after another, so that an older one never overwrites a newer one. */
    function enqueue(load: () => Promise<void>) {
      queue = queue.then(load).catch((error: unknown) => {
        console.error("course outline failed to load", error);
      });
    }

    async function reload() {
      const rows = await listLessons(courseId);
      if (!ignore) setLessons(rows);
    }

    enqueue(async () => {
      const course = await getCourse(courseId);
      if (ignore || (course.depth !== 4 && course.depth !== 5)) return;
      planned = true;
      setTitles(moduleTitles(course.depth, course.planJson));
      setDepth(course.depth);
      await reload();
    });

    return () => {
      ignore = true;
      unlisten?.();
    };
  }, [courseId]);

  const shownId = currentLessonId ?? lessons[0]?.id;
  const position = lessons.findIndex(({ id }) => id === shownId);
  const open = useCallback(
    (step: number) => {
      const target = position === -1 ? undefined : lessons[position + step];
      if (target) void navigate(`/course/${courseId}/${target.id}`);
    },
    [courseId, lessons, navigate, position],
  );
  const next = useCallback(() => {
    open(1);
  }, [open]);
  const previous = useCallback(() => {
    open(-1);
  }, [open]);
  const planned = depth !== undefined;
  useShortcut("next-lesson", next, planned);
  useShortcut("prev-lesson", previous, planned);

  function retry(lesson: Lesson) {
    setRetryFailure(undefined);
    // The backend announces only the end of the run, so show "generating" now: no second click starts a second run.
    setLessons((current) => current.map((row) => (row.id === lesson.id ? { ...row, status: "generating" } : row)));
    generateLesson(lesson.id).catch((error: unknown) => {
      setRetryFailure(t.retryFailed(errorMessage(error)));
      setLessons((current) => current.map((row) => (row.id === lesson.id ? lesson : row)));
    });
  }

  if (!planned) return null;

  const modules = new Map<number, Lesson[]>();
  for (const lesson of lessons) modules.set(lesson.moduleIndex, [...(modules.get(lesson.moduleIndex) ?? []), lesson]);

  return (
    <nav aria-label={t.label} style={{ flex: "0 0 16rem" }}>
      {retryFailure !== undefined && <p role="alert">{retryFailure}</p>}
      {[...modules].map(([moduleIndex, rows]) => (
        <section key={moduleIndex}>
          <h2>{titles[moduleIndex] ?? t.module(moduleIndex + 1)}</h2>
          <ol>
            {rows.map((lesson) => {
              const status = t.status[lesson.status];
              return (
                <li key={lesson.id}>
                  <Link
                    to={`/course/${courseId}/${lesson.id}`}
                    aria-current={lesson.id === shownId ? CURRENT : undefined}
                  >
                    {lesson.title}
                    <span style={{ display: "block" }}>
                      <span aria-hidden="true" style={{ marginInlineEnd: "0.4em" }}>
                        {status.icon}
                      </span>
                      {status.word}
                    </span>
                  </Link>
                  {lesson.status === "failed" && (
                    <button
                      type="button"
                      aria-label={t.retryLesson(lesson.title)}
                      onClick={() => {
                        retry(lesson);
                      }}
                    >
                      {t.retry}
                    </button>
                  )}
                </li>
              );
            })}
          </ol>
        </section>
      ))}
    </nav>
  );
}
