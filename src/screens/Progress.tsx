// The Progress screen (spec: Scope & Budget » Progress statistics): what is mastered, what is due and what
// has been spent. No streaks, badges or goals.
import { useEffect, useState } from "react";
import { getProgress } from "../ipc/progress";
import type { CourseProgress, Progress as ProgressData } from "../ipc/types";
import { en } from "../strings/en";

const t = en.progress;

const percent = new Intl.NumberFormat("en", { style: "percent", maximumFractionDigits: 0 });
const money = new Intl.NumberFormat("en", { style: "currency", currency: "USD" });
const MS_PER_MINUTE = 60_000;

/** Study time as hours and whole minutes. */
function duration(ms: number): string {
  const minutes = Math.floor(ms / MS_PER_MINUTE);
  return t.studyTotal(Math.floor(minutes / 60), minutes % 60);
}

export function Progress() {
  const [progress, setProgress] = useState<ProgressData>();
  const [loadFailure, setLoadFailure] = useState<string>();

  useEffect(() => {
    getProgress().then(setProgress, (reason: unknown) => {
      setLoadFailure(String(reason));
    });
  }, []);

  return (
    <main className="progress">
      <h1>{t.title}</h1>
      {loadFailure !== undefined && <p role="alert">{t.loadFailed(loadFailure)}</p>}
      {progress === undefined && loadFailure === undefined && <p role="status">{t.loading}</p>}
      {progress !== undefined && (
        <>
          <Courses courses={progress.courses} />
          <ReviewActivity progress={progress} />
          <section aria-labelledby="progress-study">
            <h2 id="progress-study">{t.studyHeading}</h2>
            <p>{progress.studyMs > 0 ? duration(progress.studyMs) : t.studyEmpty}</p>
          </section>
          <section aria-labelledby="progress-spend">
            <h2 id="progress-spend">{t.spendHeading}</h2>
            {progress.spend.length === 0 && <p>{t.spendEmpty}</p>}
            <ul>
              {progress.spend.map((row) => (
                <li key={row.provider}>
                  {t.spendRow(row.provider, money.format(row.monthToDateUsd), money.format(row.allTimeUsd))}
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </main>
  );
}

function Courses({ courses }: { courses: CourseProgress[] }) {
  return (
    <section aria-labelledby="progress-courses">
      <h2 id="progress-courses">{t.coursesHeading}</h2>
      {courses.length === 0 && <p>{t.coursesEmpty}</p>}
      {courses.map((course) => (
        <article key={course.id} aria-labelledby={`course-${course.id}`}>
          <h3 id={`course-${course.id}`}>{course.title}</h3>
          <p>{t.lessonsCompleted(course.lessonsCompleted, course.lessonsTotal)}</p>
          <h4>{t.assessmentsHeading}</h4>
          {course.assessments.length === 0 && <p>{t.noAssessments}</p>}
          <ul>
            {course.assessments.map((assessment) => (
              <li key={`${assessment.lessonTitle}/${assessment.assessmentKey}`}>
                {t.assessmentScore(assessment.lessonTitle, assessment.assessmentKey, percent.format(assessment.score))}
              </li>
            ))}
          </ul>
          <h4>{t.objectivesHeading}</h4>
          {course.objectives.length === 0 && <p>{t.noObjectives}</p>}
          <ul className="progress-objectives">
            {course.objectives.map((objective) => {
              const id = `objective-${course.id}-${objective.key}`;
              return (
                <li key={objective.key}>
                  <label htmlFor={id}>{objective.text}</label>{" "}
                  <meter id={id} min={0} max={1} value={objective.mastery} />{" "}
                  <span>{percent.format(objective.mastery)}</span>
                </li>
              );
            })}
          </ul>
        </article>
      ))}
    </section>
  );
}

function ReviewActivity({ progress }: { progress: ProgressData }) {
  const days = progress.reviewsPerDay;
  const total = days.reduce((sum, day) => sum + day.count, 0);
  const max = Math.max(...days.map((day) => day.count), 0);
  return (
    <section aria-labelledby="progress-review">
      <h2 id="progress-review">{t.reviewHeading}</h2>
      <p>{t.dueToday(progress.dueToday)}</p>
      <p>{t.dueNext7Days(progress.dueNext7Days)}</p>
      <h3>{t.reviewsHeading}</h3>
      {total === 0 && <p>{t.reviewsEmpty}</p>}
      <p>{t.reviewsTotal(total)}</p>
      <ul className="progress-bars">
        {days.map((day) => (
          <li key={day.day} aria-label={t.reviewsDay(day.day, day.count)}>
            <div className="progress-bar" style={{ height: `${String(max === 0 ? 0 : (day.count / max) * 100)}%` }} />
          </li>
        ))}
      </ul>
    </section>
  );
}
