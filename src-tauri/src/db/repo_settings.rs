//! The `settings` table: raw JSON values by key. Typed settings with defaults come later (#23).

use rusqlite::Connection;
use serde_json::Value;

use super::{parse_json, query_all, DbError};

pub fn get_setting(conn: &Connection, key: &str) -> Result<Option<Value>, DbError> {
    let mut values = query_all(conn, "SELECT value_json FROM settings WHERE key = ?1", [key], |row| {
        parse_json(row.get(0)?)
    })?;
    Ok(values.pop())
}

pub fn set_setting(conn: &Connection, key: &str, value: &Value) -> Result<(), DbError> {
    conn.execute(
        "INSERT INTO settings (key, value_json) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
        [key, &serde_json::to_string(value)?],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::db::test_support::memory_db;

    #[test]
    fn a_setting_is_absent_until_set_and_can_be_overwritten() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        assert_eq!(get_setting(&conn, "theme").expect("read"), None);

        set_setting(&conn, "theme", &json!("dark")).expect("set");
        assert_eq!(get_setting(&conn, "theme").expect("read"), Some(json!("dark")));

        let nested = json!({ "a": [1, 2.5, null, true], "b": { "c": "d" } });
        set_setting(&conn, "theme", &nested).expect("overwrite");
        assert_eq!(get_setting(&conn, "theme").expect("read"), Some(nested));
    }
}
