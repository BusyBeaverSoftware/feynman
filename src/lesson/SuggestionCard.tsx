// The Suggestion card (spec: Scope & Budget » Assessments, mastery and adaptive suggestions): weak objectives
// and an offer of a review lesson. Nothing is added unless the learner presses Add lesson.
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { dismissSuggestion } from "../ipc/db";
import { generateLesson, generateRemedialLesson, onProgress, type GenerationProgress } from "../ipc/gen";
import type { WeakObjective } from "../progress/suggest";
import { en } from "../strings/en";

const t = en.suggestion;

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

interface SuggestionCardProps {
  courseId: string;
  /** The lesson after which the review lesson goes. */
  lessonId: string;
  objectives: readonly WeakObjective[];
  onDismissed: () => void;
}

export function SuggestionCard({ courseId, lessonId, objectives, onDismissed }: SuggestionCardProps) {
  const [busy, setBusy] = useState(false);
  const [remedialId, setRemedialId] = useState<string>();
  // The latest event by lesson id, kept from the start so that none is missed while the command is running.
  const [events, setEvents] = useState<ReadonlyMap<string, GenerationProgress>>(new Map());
  const [failure, setFailure] = useState<string>();

  useEffect(() => {
    let ignore = false; // StrictMode runs this twice: the first run's results are dropped
    let unlisten: (() => void) | undefined;
    void onProgress((event) => {
      if (ignore || event.courseId !== courseId || event.lessonId === undefined) return;
      const id = event.lessonId;
      setEvents((current) => new Map(current).set(id, event));
    }).then((stop) => {
      if (ignore) stop();
      else unlisten = stop;
    });
    return () => {
      ignore = true;
      unlisten?.();
    };
  }, [courseId]);

  const event = remedialId === undefined ? undefined : events.get(remedialId);

  async function add() {
    setBusy(true);
    setFailure(undefined);
    try {
      setRemedialId(
        await generateRemedialLesson(
          courseId,
          lessonId,
          objectives.map(({ key }) => key),
        ),
      );
    } catch (error) {
      setFailure(t.addFailed(errorMessage(error)));
      setBusy(false);
    }
  }

  async function retry(id: string) {
    setFailure(undefined);
    setEvents((current) => {
      const next = new Map(current);
      next.delete(id);
      return next;
    });
    try {
      await generateLesson(id);
    } catch (error) {
      setFailure(t.addFailed(errorMessage(error)));
    }
  }

  async function notNow() {
    setFailure(undefined);
    try {
      await Promise.all(objectives.map(({ key, mastery }) => dismissSuggestion(courseId, key, mastery)));
    } catch (error) {
      setFailure(t.dismissFailed(errorMessage(error)));
      return;
    }
    onDismissed();
  }

  return (
    <section aria-labelledby="suggestion-heading">
      <h2 id="suggestion-heading">{t.heading}</h2>
      <p>
        {t.shaky(objectives.map(({ text }) => text).join(", "))} {t.offer}
      </p>
      {failure !== undefined && <p role="alert">{failure}</p>}
      {remedialId === undefined && (
        <>
          <button type="button" disabled={busy} onClick={() => void add()}>
            {t.add}
          </button>{" "}
          <button type="button" onClick={() => void notNow()}>
            {t.notNow}
          </button>
        </>
      )}
      {remedialId !== undefined && event?.phase !== "done" && event?.phase !== "failed" && (
        <p role="status">{event ? t.generating(event.phase, event.pct) : t.adding}</p>
      )}
      {remedialId !== undefined && event?.phase === "failed" && (
        <p role="alert">
          {t.failed}
          {event.message !== "" && ` ${event.message}`}{" "}
          <button type="button" onClick={() => void retry(remedialId)}>
            {t.retry}
          </button>
        </p>
      )}
      {remedialId !== undefined && event?.phase === "done" && (
        <Link to={`/course/${courseId}/${remedialId}`}>{t.open}</Link>
      )}
    </section>
  );
}
