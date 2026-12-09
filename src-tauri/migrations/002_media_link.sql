-- Links a media row to the lesson block that asked for it (ISSUE-024a).
ALTER TABLE media ADD COLUMN lesson_id TEXT REFERENCES lessons(id) ON DELETE CASCADE;
ALTER TABLE media ADD COLUMN block_index INTEGER;
ALTER TABLE media ADD COLUMN failure TEXT CHECK (failure IN ('network','no_match'));
ALTER TABLE media ADD COLUMN mime TEXT;
CREATE UNIQUE INDEX media_block ON media(lesson_id, block_index, kind);
