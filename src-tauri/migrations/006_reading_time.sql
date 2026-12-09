-- 006_reading_time.sql: reading time per lesson, counted in total study time (ISSUE-032b).
ALTER TABLE lessons ADD COLUMN reading_ms INTEGER NOT NULL DEFAULT 0;
DROP VIEW progress_study_ms;
CREATE VIEW progress_study_ms AS
SELECT (SELECT TOTAL(MAX(0.0, (julianday(submitted_at) - julianday(started_at)) * 86400000.0)) FROM attempts)
     + (SELECT TOTAL(reading_ms) FROM lessons) AS study_ms;
