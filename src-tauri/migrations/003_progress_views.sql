-- 003_progress_views.sql: the read-only views behind the Progress screen (ISSUE-032a). No new tables.
-- Timestamps are stored as UTC ISO text; per-day buckets are local days, as in repo_review.rs.

-- Per course (not archived): lesson counts.
CREATE VIEW progress_course_lessons AS
SELECT c.id AS id, COALESCE(c.title, c.query) AS title, c.depth AS depth, c.created_at AS created_at,
       COUNT(l.id) AS lessons_total,
       COALESCE(SUM(l.status = 'completed'), 0) AS lessons_completed
FROM courses c LEFT JOIN lessons l ON l.course_id = c.id
WHERE c.status <> 'archived'
GROUP BY c.id;

-- Per (lesson, assessment_key): Σ(score × points) / Σpoints over each activity's latest attempt.
-- Keep in step with `assessmentScore` in src/progress/assessment.ts. A null score counts as 0; a
-- missing `points` counts as 0 points; an assessment with an activity that has no attempt, or with
-- Σpoints = 0, has no row.
CREATE VIEW progress_assessment_scores AS
WITH latest AS (
  SELECT a.lesson_id AS lesson_id, a.assessment_key AS assessment_key,
         COALESCE(json_extract(a.content_json, '$.points'), 0) AS points,
         -- NULL only when the activity has no attempt at all.
         (SELECT COALESCE(t.score, 0) FROM attempts t WHERE t.activity_id = a.id
           ORDER BY t.attempt_number DESC LIMIT 1) AS score
  FROM activities a
  WHERE a.assessment_key IS NOT NULL
)
SELECT l.course_id AS course_id, latest.lesson_id AS lesson_id, l.title AS lesson_title,
       l.module_index AS module_index, l.lesson_index AS lesson_index,
       latest.assessment_key AS assessment_key,
       SUM(latest.score * latest.points) / SUM(latest.points) AS score
FROM latest JOIN lessons l ON l.id = latest.lesson_id
GROUP BY latest.lesson_id, latest.assessment_key
HAVING COUNT(latest.score) = COUNT(*) AND SUM(latest.points) > 0;

-- Reviews per local day for the last 30 days (today included); days without reviews have no row.
CREATE VIEW progress_reviews_per_day AS
SELECT date(reviewed_at, 'localtime') AS day, COUNT(*) AS count
FROM review_logs
WHERE date(reviewed_at, 'localtime') >= date('now', 'localtime', '-29 days')
GROUP BY day;

-- One row: the sum of attempt durations in milliseconds, negative durations counted as 0.
CREATE VIEW progress_study_ms AS
SELECT TOTAL(MAX(0.0, (julianday(submitted_at) - julianday(started_at)) * 86400000.0)) AS study_ms
FROM attempts;

-- Spend per provider. The month filter is the one of `month_to_date_usd` in db/repo_cost.rs.
CREATE VIEW progress_spend_by_provider AS
SELECT provider,
       TOTAL(CASE WHEN at >= strftime('%Y-%m-01T00:00:00.000Z','now') THEN usd ELSE 0 END) AS month_to_date_usd,
       TOTAL(usd) AS all_time_usd
FROM cost_events
GROUP BY provider;
