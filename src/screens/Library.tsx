// The Library screen (spec: Product Type » Screens and navigation): find, archive, restore and delete courses.
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import type { DepthLevel } from "../activities/core/types";
import { DEPTH_LEVELS } from "../depth/levels";
import { deleteCourse, listCourses, setCourseArchived } from "../ipc/db";
import type { Course } from "../ipc/types";
import { en } from "../strings/en";

type Show = "active" | "archived";

const SHOW_CHOICES: readonly { value: Show; label: string }[] = [
  { value: "active", label: en.library.showActive },
  { value: "archived", label: en.library.showArchived },
];

export function Library() {
  // In `listCourses()` order, which the filters keep.
  const [courses, setCourses] = useState<Course[]>();
  const [text, setText] = useState("");
  const [depth, setDepth] = useState<"all" | DepthLevel>("all");
  const [show, setShow] = useState<Show>("active");
  const [confirming, setConfirming] = useState<string | null>(null);
  const [error, setError] = useState<string>();

  useEffect(() => {
    listCourses().then(setCourses, (reason: unknown) => {
      setError(en.library.loadFailed(String(reason)));
    });
  }, []);

  const needle = text.trim().toLowerCase();
  const shown = courses?.filter(
    (course) =>
      (course.status === "archived") === (show === "archived") &&
      (depth === "all" || course.depth === depth) &&
      `${course.title ?? ""} ${course.query}`.toLowerCase().includes(needle),
  );

  /** Runs a backend call, and changes the list only once it has succeeded. */
  async function change(
    failure: (cause: string) => string,
    call: () => Promise<void>,
    update: (list: Course[]) => Course[],
  ) {
    setError(undefined);
    try {
      await call();
      setCourses((list) => list && update(list));
    } catch (reason) {
      setError(failure(String(reason)));
    }
  }

  function setArchived(id: string, archived: boolean) {
    return change(
      archived ? en.library.archiveFailed : en.library.restoreFailed,
      () => setCourseArchived(id, archived),
      (list) =>
        list.map((course) => (course.id === id ? { ...course, status: archived ? "archived" : "ready" } : course)),
    );
  }

  function remove(id: string) {
    return change(
      en.library.deleteFailed,
      () => deleteCourse(id),
      (list) => list.filter((course) => course.id !== id),
    );
  }

  return (
    <main>
      <h1>{en.library.title}</h1>
      <p>
        <label htmlFor="library-text">{en.library.textLabel}</label>{" "}
        <input
          id="library-text"
          type="search"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
          }}
        />
      </p>
      <p>
        <label htmlFor="library-depth">{en.library.depthLabel}</label>{" "}
        <select
          id="library-depth"
          value={depth}
          onChange={(event) => {
            const { value } = event.target;
            setDepth(value === "all" ? "all" : (Number(value) as DepthLevel));
          }}
        >
          <option value="all">{en.library.depthAll}</option>
          {Object.values(DEPTH_LEVELS).map((level) => (
            <option key={level.depth} value={level.depth}>
              {level.name}
            </option>
          ))}
        </select>
      </p>
      <fieldset>
        <legend>{en.library.showLegend}</legend>
        {SHOW_CHOICES.map(({ value, label }) => (
          <label key={value}>
            <input
              type="radio"
              name="show"
              checked={show === value}
              onChange={() => {
                setShow(value);
              }}
            />{" "}
            {label}{" "}
          </label>
        ))}
      </fieldset>
      {error !== undefined && <p role="alert">{error}</p>}
      {courses?.length === 0 && <p>{en.library.empty}</p>}
      {courses !== undefined && courses.length > 0 && shown?.length === 0 && <p>{en.library.noMatch}</p>}
      {shown !== undefined && shown.length > 0 && (
        <ul>
          {shown.map((course) => (
            <CourseRow
              key={course.id}
              course={course}
              confirming={confirming === course.id}
              onConfirming={(open) => {
                setConfirming(open ? course.id : null);
              }}
              onArchive={(archived) => setArchived(course.id, archived)}
              onDelete={() => remove(course.id)}
            />
          ))}
        </ul>
      )}
    </main>
  );
}

interface CourseRowProps {
  course: Course;
  /** Whether the row is asking to confirm its deletion. */
  confirming: boolean;
  onConfirming: (open: boolean) => void;
  onArchive: (archived: boolean) => Promise<void>;
  onDelete: () => Promise<void>;
}

function CourseRow({ course, confirming, onConfirming, onArchive, onDelete }: CourseRowProps) {
  // A second press, or a Cancel, must not race a call that is already on its way.
  const [busy, setBusy] = useState(false);
  const deleteButton = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const cancelled = useRef(false);
  const name = course.title ?? course.query;
  const nameId = `course-${course.id}`;

  // The pressed button is gone after each switch, so focus has to be placed by hand.
  useEffect(() => {
    if (confirming) cancelButton.current?.focus();
    else if (cancelled.current) deleteButton.current?.focus();
    cancelled.current = false;
  }, [confirming]);

  function run(action: () => Promise<void>) {
    setBusy(true);
    void action().finally(() => {
      setBusy(false);
    });
  }

  if (confirming) {
    return (
      <li>
        <span id={nameId}>{en.library.confirmDelete(name)}</span>{" "}
        <button
          type="button"
          aria-describedby={nameId}
          disabled={busy}
          onClick={() => {
            run(onDelete);
          }}
        >
          {en.library.delete}
        </button>{" "}
        <button
          ref={cancelButton}
          type="button"
          disabled={busy}
          onClick={() => {
            cancelled.current = true;
            onConfirming(false);
          }}
        >
          {en.library.cancel}
        </button>
      </li>
    );
  }

  return (
    <li>
      <Link id={nameId} to={`/course/${course.id}`}>
        {name}
      </Link>{" "}
      <span>
        {DEPTH_LEVELS[course.depth as DepthLevel].name} · {course.status}
      </span>{" "}
      {(course.status === "ready" || course.status === "archived") && (
        <>
          <button
            type="button"
            aria-describedby={nameId}
            disabled={busy}
            onClick={() => {
              run(() => onArchive(course.status === "ready"));
            }}
          >
            {course.status === "ready" ? en.library.archive : en.library.restore}
          </button>{" "}
        </>
      )}
      <button
        ref={deleteButton}
        type="button"
        aria-describedby={nameId}
        onClick={() => {
          onConfirming(true);
        }}
      >
        {en.library.delete}
      </button>
    </li>
  );
}
