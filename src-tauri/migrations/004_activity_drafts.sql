-- One saved, ungraded draft per activity (ISSUE-042b); deleted when an attempt is saved.
CREATE TABLE activity_drafts (
  activity_id TEXT PRIMARY KEY REFERENCES activities(id) ON DELETE CASCADE,
  response_json TEXT NOT NULL,
  saved_at TEXT NOT NULL
);
