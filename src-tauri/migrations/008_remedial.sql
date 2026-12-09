-- Remedial lessons (ISSUE-031): the suggestions a learner dismissed with "Not now", and what each
-- remedial lesson was asked to repair.
CREATE TABLE suggestion_dismissals (course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  objective_key TEXT NOT NULL, mastery REAL NOT NULL, PRIMARY KEY (course_id, objective_key));
CREATE TABLE remedial_requests (lesson_id TEXT PRIMARY KEY REFERENCES lessons(id) ON DELETE CASCADE,
  objective_keys_json TEXT NOT NULL, misconceptions_json TEXT NOT NULL);
