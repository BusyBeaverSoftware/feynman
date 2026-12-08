-- 001_init.sql
CREATE TABLE courses (id TEXT PRIMARY KEY, query TEXT NOT NULL, depth INTEGER NOT NULL CHECK (depth BETWEEN 1 AND 5),
  title TEXT, status TEXT NOT NULL CHECK (status IN ('planning','ready','failed','archived')),
  plan_json TEXT, review_enabled INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, last_opened_at TEXT);
CREATE TABLE lessons (id TEXT PRIMARY KEY, course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  module_index INTEGER NOT NULL, lesson_index INTEGER NOT NULL, title TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','generating','ready','failed','completed')),
  kind TEXT NOT NULL DEFAULT 'planned' CHECK (kind IN ('planned','remedial')),
  content_json TEXT, summary TEXT, generated_at TEXT, UNIQUE (course_id, module_index, lesson_index));
CREATE TABLE activities (id TEXT PRIMARY KEY, lesson_id TEXT NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  key TEXT NOT NULL, type TEXT NOT NULL, schema_version INTEGER NOT NULL, content_json TEXT NOT NULL,
  assessment_key TEXT, position INTEGER NOT NULL, UNIQUE (lesson_id, key));
CREATE TABLE attempts (id TEXT PRIMARY KEY, activity_id TEXT NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
  attempt_number INTEGER NOT NULL, response_json TEXT NOT NULL, hints_used INTEGER NOT NULL, confidence INTEGER,
  started_at TEXT NOT NULL, submitted_at TEXT NOT NULL, result_json TEXT NOT NULL, score REAL, outcome TEXT NOT NULL);
CREATE TABLE objective_mastery (course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE, objective_key TEXT NOT NULL,
  mastery REAL NOT NULL, evidence_count INTEGER NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (course_id, objective_key));
CREATE TABLE review_cards (id TEXT PRIMARY KEY, activity_id TEXT NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
  item_key TEXT NOT NULL, front TEXT NOT NULL, back TEXT NOT NULL, fsrs_json TEXT NOT NULL, due_at TEXT NOT NULL,
  suspended INTEGER NOT NULL DEFAULT 0, UNIQUE (activity_id, item_key));
CREATE TABLE review_logs (id TEXT PRIMARY KEY, card_id TEXT NOT NULL REFERENCES review_cards(id) ON DELETE CASCADE,
  rating TEXT NOT NULL, reviewed_at TEXT NOT NULL, elapsed_ms INTEGER NOT NULL);
CREATE TABLE media (id TEXT PRIMARY KEY, course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('image','video','narration')), status TEXT NOT NULL CHECK (status IN ('pending','ready','failed')),
  request_json TEXT NOT NULL, local_path TEXT, remote_url TEXT, source TEXT, license TEXT, attribution TEXT, sha256 TEXT);
CREATE TABLE cost_events (id TEXT PRIMARY KEY, course_id TEXT REFERENCES courses(id) ON DELETE SET NULL, at TEXT NOT NULL,
  provider TEXT NOT NULL, model TEXT NOT NULL, purpose TEXT NOT NULL, input_tokens INTEGER, output_tokens INTEGER,
  cache_read_tokens INTEGER, cache_write_tokens INTEGER, units INTEGER, usd REAL NOT NULL);
CREATE TABLE generation_log (id TEXT PRIMARY KEY, course_id TEXT, lesson_id TEXT, at TEXT NOT NULL, level TEXT NOT NULL, message TEXT NOT NULL, detail_json TEXT);
CREATE TABLE settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL);
