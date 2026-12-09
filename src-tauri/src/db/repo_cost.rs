//! The `cost_events` table: one row per paid API response.

use rusqlite::{params, Connection};

use super::{new_id, now_iso, DbError};
use crate::ai::Usage;

/// Records one response, dated now. `course_id` stays NULL.
pub fn insert_cost_event(
    conn: &Connection,
    provider: &str,
    model: &str,
    purpose: &str,
    usage: &Usage,
    units: Option<i64>,
    usd: f64,
) -> Result<(), DbError> {
    let tokens = |count: u64| i64::try_from(count).unwrap_or(i64::MAX);
    conn.execute(
        "INSERT INTO cost_events (id, at, provider, model, purpose, input_tokens, output_tokens,
                                  cache_read_tokens, cache_write_tokens, units, usd)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        params![
            new_id(),
            now_iso(conn)?,
            provider,
            model,
            purpose,
            tokens(usage.input_tokens),
            tokens(usage.output_tokens),
            tokens(usage.cache_read_input_tokens),
            tokens(usage.cache_creation_input_tokens),
            units,
            usd,
        ],
    )?;
    Ok(())
}

/// The spend of the current UTC calendar month.
pub fn month_to_date_usd(conn: &Connection) -> Result<f64, DbError> {
    Ok(conn.query_row(
        // TOTAL is always a float, 0.0 for no rows.
        "SELECT TOTAL(usd) FROM cost_events WHERE at >= strftime('%Y-%m-01T00:00:00.000Z','now')",
        [],
        |row| row.get(0),
    )?)
}

/// A row dated `at`, for tests.
#[cfg(test)]
fn insert_cost_event_at(conn: &Connection, at: &str, usd: f64) {
    conn.execute(
        "INSERT INTO cost_events (id, at, provider, model, purpose, usd)
         VALUES (?1, ?2, 'anthropic', 'model', 'writer', ?3)",
        params![new_id(), at, usd],
    )
    .expect("inserted");
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::test_support::memory_db;

    fn assert_total(conn: &Connection, expected: f64) {
        let total = month_to_date_usd(conn).expect("total");
        assert!((total - expected).abs() < 1e-9, "{total} != {expected}");
    }

    /// A time relative to the start of the current month, as stored.
    fn from_month_start(conn: &Connection, offset: &str) -> String {
        conn.query_row(
            "SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now','start of month',?1)",
            [offset],
            |row| row.get(0),
        )
        .expect("time")
    }

    #[test]
    fn an_empty_table_totals_zero() {
        let db = memory_db();

        assert_total(&db.conn().expect("lock"), 0.0);
    }

    #[test]
    fn only_this_months_rows_are_summed() {
        let db = memory_db();
        let conn = db.conn().expect("lock");
        insert_cost_event_at(&conn, "2020-01-15T12:00:00.000Z", 100.0);
        insert_cost_event_at(&conn, "2025-12-31T23:59:59.999Z", 200.0);
        insert_cost_event_at(&conn, &from_month_start(&conn, "-0.001 seconds"), 400.0);
        insert_cost_event_at(&conn, &from_month_start(&conn, "+0 seconds"), 1.25);
        insert_cost_event(&conn, "anthropic", "model", "writer", &Usage::default(), None, 0.5).expect("inserted");

        assert_total(&conn, 1.75);
    }
}
