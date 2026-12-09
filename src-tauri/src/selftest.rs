//! Debug-only plumbing for `make lab-security` (scripts/lab-security.sh): the real binary proves that a
//! lab sandbox cannot reach the network, the app backend or the parent page. None of this exists in a
//! release build: the module itself is `#[cfg(debug_assertions)]` and so is its handler list in lib.rs.

use std::sync::atomic::{AtomicBool, Ordering};

use serde_json::{json, Value};

/// Set by [`selftest_forged_probe`], which only a forged call from a sandbox frame could ever run.
static FORGED_PROBE_RAN: AtomicBool = AtomicBool::new(false);

/// What the harness asked for in the environment: `FEYNMAN_SELFTEST` (`lab`) and
/// `FEYNMAN_SELFTEST_CANARY` (the canary server's base URL), or null when not self-testing.
#[tauri::command]
pub fn selftest_mode() -> Value {
    match std::env::var("FEYNMAN_SELFTEST") {
        Ok(mode) if !mode.is_empty() => json!({
            "mode": mode,
            "canary": std::env::var("FEYNMAN_SELFTEST_CANARY").unwrap_or_default(),
        }),
        _ => Value::Null,
    }
}

/// The forge probe's target. The front end never calls it: if this runs, a sandbox frame got an
/// invoke through, and the report says so.
#[tauri::command]
pub fn selftest_forged_probe() {
    FORGED_PROBE_RAN.store(true, Ordering::SeqCst);
}

/// Prints the report as one `FEYNMAN-SELFTEST <json>` line on stdout, with `forgedProbeRan` added,
/// and exits the app.
#[tauri::command]
pub fn selftest_report(app: tauri::AppHandle, report: Value) {
    println!("FEYNMAN-SELFTEST {}", with_forged_flag(report));
    app.exit(0);
}

fn with_forged_flag(report: Value) -> Value {
    let ran = FORGED_PROBE_RAN.load(Ordering::SeqCst);
    match report {
        Value::Object(mut map) => {
            map.insert("forgedProbeRan".into(), Value::Bool(ran));
            Value::Object(map)
        }
        other => json!({ "report": other, "forgedProbeRan": ran }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_report_carries_forged_probe_ran() {
        let object = with_forged_flag(json!({ "cases": [] }));
        assert_eq!(object["forgedProbeRan"], json!(false));
        assert_eq!(object["cases"], json!([]));
        let other = with_forged_flag(json!(1));
        assert_eq!(other, json!({ "report": 1, "forgedProbeRan": false }));
    }
}
