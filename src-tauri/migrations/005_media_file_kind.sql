-- A project's file deliverable is a `media` row of kind 'file' (ISSUE-042c). SQLite cannot alter a
-- CHECK, so the table is rebuilt. No table references media(id), so dropping it is safe.
CREATE TABLE media_new (
  id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('image','video','narration','file')),
  status TEXT NOT NULL CHECK (status IN ('pending','ready','failed')),
  request_json TEXT NOT NULL,
  local_path TEXT, remote_url TEXT, source TEXT, license TEXT, attribution TEXT, sha256 TEXT,
  lesson_id TEXT REFERENCES lessons(id) ON DELETE CASCADE,
  block_index INTEGER,
  failure TEXT CHECK (failure IN ('network','no_match')),
  mime TEXT
);
INSERT INTO media_new (id, course_id, kind, status, request_json, local_path, remote_url, source, license,
    attribution, sha256, lesson_id, block_index, failure, mime)
  SELECT id, course_id, kind, status, request_json, local_path, remote_url, source, license,
    attribution, sha256, lesson_id, block_index, failure, mime FROM media;
DROP TABLE media;
ALTER TABLE media_new RENAME TO media;
CREATE UNIQUE INDEX media_block ON media(lesson_id, block_index, kind);
