//! SQLite store and repositories (ISSUE-002). The repositories take a `&Connection`, so they
//! are tested without Tauri; `commands` is the only thing the front end can reach.

pub mod commands;
pub mod repo_activities;
pub mod repo_attempts;
pub mod repo_cost;
pub mod repo_courses;
pub mod repo_drafts;
pub mod repo_generation_log;
pub mod repo_lessons;
pub mod repo_mastery;
pub mod repo_media;
pub mod repo_progress;
pub mod repo_review;
pub mod repo_settings;
pub mod repo_suggestions;

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};

use rusqlite::{Connection, Params, Row};
use rusqlite_migration::{Migrations, M};
use serde_json::Value;

/// Every schema change, oldest first. Later ones append `009_*.sql` and so on.
const STEPS: &[M<'static>] = &[
    M::up(include_str!("../../migrations/001_init.sql")),
    M::up(include_str!("../../migrations/002_media_link.sql")),
    M::up(include_str!("../../migrations/003_progress_views.sql")),
    M::up(include_str!("../../migrations/004_activity_drafts.sql")),
    M::up(include_str!("../../migrations/005_media_file_kind.sql")),
    M::up(include_str!("../../migrations/006_reading_time.sql")),
    M::up(include_str!("../../migrations/007_media_title.sql")),
    M::up(include_str!("../../migrations/008_remedial.sql")),
];

pub static MIGRATIONS: Migrations<'static> = Migrations::from_slice(STEPS);

/// The database file, inside the app-data directory.
const FILE_NAME: &str = "feynman.sqlite3";

#[derive(Debug, thiserror::Error)]
pub enum DbError {
    #[error("database: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("migration: {0}")]
    Migration(#[from] rusqlite_migration::Error),
    #[error("file: {0}")]
    Io(#[from] std::io::Error),
    #[error("stored JSON: {0}")]
    Json(#[from] serde_json::Error),
    #[error("not found: {0}")]
    NotFound(String),
    #[error("invalid: {0}")]
    Invalid(String),
}

/// Tauri managed state: the one connection, and the app-data directory it lives in. Clones share
/// the connection.
#[derive(Clone)]
pub struct Db {
    conn: Arc<Mutex<Connection>>,
    data_dir: PathBuf,
}

impl Db {
    /// Opens (creating if needed) and migrates the database in `data_dir`.
    pub fn open(data_dir: &Path) -> Result<Db, DbError> {
        let conn = Connection::open(data_dir.join(FILE_NAME))?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        Self::migrated(conn, data_dir)
    }

    /// A migrated database that is forgotten on drop, for tests.
    pub fn open_in_memory(data_dir: &Path) -> Result<Db, DbError> {
        Self::migrated(Connection::open_in_memory()?, data_dir)
    }

    fn migrated(mut conn: Connection, data_dir: &Path) -> Result<Db, DbError> {
        conn.pragma_update(None, "foreign_keys", "ON")?;
        MIGRATIONS.to_latest(&mut conn)?;
        Ok(Db {
            conn: Arc::new(Mutex::new(conn)),
            data_dir: data_dir.to_owned(),
        })
    }

    /// Locks the connection.
    pub fn conn(&self) -> Result<MutexGuard<'_, Connection>, DbError> {
        self.conn
            .lock()
            .map_err(|_| DbError::Invalid("the database lock is poisoned".to_owned()))
    }

    pub fn data_dir(&self) -> &Path {
        &self.data_dir
    }
}

/// The current time as ISO-8601 UTC text, such as `2026-01-31T09:30:00.000Z`.
pub fn now_iso(conn: &Connection) -> rusqlite::Result<String> {
    conn.query_row("SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now')", [], |row| row.get(0))
}

/// A fresh ULID.
pub fn new_id() -> String {
    ulid::Ulid::new().to_string()
}

/// Parses a JSON column.
fn parse_json(text: String) -> Result<Value, DbError> {
    Ok(serde_json::from_str(&text)?)
}

/// Every row of a query.
fn query_all<T>(
    conn: &Connection,
    sql: &str,
    params: impl Params,
    from_row: fn(&Row<'_>) -> Result<T, DbError>,
) -> Result<Vec<T>, DbError> {
    conn.prepare(sql)?.query_and_then(params, from_row)?.collect()
}

/// The row a query by id selects, or `NotFound`.
fn query_by_id<T>(
    conn: &Connection,
    sql: &str,
    id: &str,
    from_row: fn(&Row<'_>) -> Result<T, DbError>,
) -> Result<T, DbError> {
    query_all(conn, sql, [id], from_row)?
        .pop()
        .ok_or_else(|| DbError::NotFound(id.to_owned()))
}

/// Turns an update that matched no row into `NotFound`.
fn expect_row(changed: usize, id: &str) -> Result<(), DbError> {
    if changed == 0 {
        return Err(DbError::NotFound(id.to_owned()));
    }
    Ok(())
}

#[cfg(test)]
pub(crate) mod test_support {
    use super::*;

    /// An empty directory under the system temp dir, removed on drop.
    pub struct TempDir(pub PathBuf);

    impl TempDir {
        pub fn new() -> TempDir {
            let path = std::env::temp_dir().join(format!("feynman-test-{}", new_id()));
            std::fs::create_dir_all(&path).expect("temp dir");
            TempDir(path)
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    /// A migrated in-memory database. Nothing is written to its data directory.
    pub fn memory_db() -> Db {
        Db::open_in_memory(&std::env::temp_dir()).expect("in-memory database")
    }
}

#[cfg(test)]
mod tests {
    use super::test_support::{memory_db, TempDir};
    use super::*;

    const TABLES: [&str; 14] = [
        "activities",
        "activity_drafts",
        "attempts",
        "cost_events",
        "courses",
        "generation_log",
        "lessons",
        "media",
        "objective_mastery",
        "remedial_requests",
        "review_cards",
        "review_logs",
        "settings",
        "suggestion_dismissals",
    ];

    fn tables(conn: &Connection) -> Vec<String> {
        query_all(
            conn,
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
            [],
            |row| Ok(row.get(0)?),
        )
        .expect("table list")
    }

    fn pragma<T: rusqlite::types::FromSql>(conn: &Connection, name: &str) -> T {
        conn.pragma_query_value(None, name, |row| row.get(0)).expect("pragma")
    }

    #[test]
    fn migrations_are_valid() {
        assert!(MIGRATIONS.validate().is_ok());
    }

    #[test]
    fn a_media_row_from_before_the_block_link_survives_the_upgrade() {
        let mut conn = Connection::open_in_memory().expect("database");
        MIGRATIONS.to_version(&mut conn, 1).expect("first schema");
        conn.execute_batch(
            "INSERT INTO courses (id, query, depth, status, created_at) VALUES ('c', 'q', 2, 'ready', 'now');
             INSERT INTO media (id, course_id, kind, status, request_json) VALUES ('m', 'c', 'image', 'ready', '{}');",
        )
        .expect("old rows");

        MIGRATIONS.to_latest(&mut conn).expect("upgraded");

        let media = repo_media::get(&conn, "m").expect("row");
        assert_eq!((media.lesson_id, media.block_index), (None, None));
        assert_eq!((media.failure, media.mime), (None, None));
    }

    #[test]
    fn the_media_rebuild_keeps_rows_and_accepts_the_file_kind() {
        let mut conn = Connection::open_in_memory().expect("database");
        conn.pragma_update(None, "foreign_keys", "ON").expect("pragma");
        MIGRATIONS.to_version(&mut conn, 4).expect("schema before the rebuild");
        conn.execute_batch(
            "INSERT INTO courses (id, query, depth, status, created_at) VALUES ('c', 'q', 2, 'ready', 'now');
             INSERT INTO media (id, course_id, kind, status, request_json, mime, failure)
               VALUES ('m', 'c', 'image', 'failed', '{}', 'image/png', 'no_match');",
        )
        .expect("old rows");

        MIGRATIONS.to_latest(&mut conn).expect("upgraded");

        let media = repo_media::get(&conn, "m").expect("row");
        assert_eq!(
            (media.kind.as_str(), media.mime.as_deref(), media.failure.as_deref()),
            ("image", Some("image/png"), Some("no_match"))
        );
        let file =
            "INSERT INTO media (id, course_id, kind, status, request_json) VALUES ('f', 'c', 'file', 'ready', '{}')";
        conn.execute(file, []).expect("a file row");
        conn.execute(&file.replace("'f'", "'g'").replace("'file'", "'doc'"), [])
            .expect_err("an unknown kind is still refused");
    }

    #[test]
    fn migrating_an_empty_database_creates_every_table_with_foreign_keys_on() {
        let db = memory_db();
        let conn = db.conn().expect("lock");

        assert_eq!(tables(&conn), TABLES);
        assert_eq!(pragma::<i64>(&conn, "foreign_keys"), 1);
    }

    #[test]
    fn opening_creates_the_database_file_in_wal_mode_and_can_be_repeated() {
        let dir = TempDir::new();
        for _launch in 0..2 {
            let db = Db::open(&dir.0).expect("opened");
            let conn = db.conn().expect("lock");

            assert!(dir.0.join("feynman.sqlite3").is_file());
            assert_eq!(pragma::<String>(&conn, "journal_mode"), "wal");
            assert_eq!(pragma::<i64>(&conn, "foreign_keys"), 1);
            assert_eq!(tables(&conn), TABLES);
            assert_eq!(db.data_dir(), dir.0);
        }
    }

    #[test]
    fn now_iso_is_utc_with_milliseconds() {
        let db = memory_db();
        let now = now_iso(&db.conn().expect("lock")).expect("time");

        let shape: String = now.chars().map(|c| if c.is_ascii_digit() { '0' } else { c }).collect();
        assert_eq!(shape, "0000-00-00T00:00:00.000Z");
    }
}
