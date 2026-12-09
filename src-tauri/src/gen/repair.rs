//! What happens to an invalid answer (DEC-13): one repair call, and for a lesson, dropping what is
//! still invalid.

use std::collections::BTreeMap;

use serde_json::{json, Value};

use super::lesson::send;
use super::{GenError, Issue, LogEntry};
use crate::ai::{AiClient, AiRequest, MessageResult};

/// The path of errors about the lesson's block counts, which no single block is to blame for.
pub(super) const BLOCKS: &str = "/blocks";

/// `what` names the thing repaired: "lesson" or "course plan".
fn repair_prompt(query: &str, invalid: &str, errors: &[Issue], what: &str) -> String {
    let errors: Vec<String> = errors
        .iter()
        .map(|issue| format!("- {}: {}", issue.path, issue.message))
        .collect();
    format!(
        "{query}\n\n## Your previous answer, which is invalid\n\n{invalid}\n\n## Errors\n\n{}\n\n\
         Return the whole corrected {what} as JSON.",
        errors.join("\n")
    )
}

/// Asks once for a corrected `what`. Everything but the user message is as in `request`, so the
/// cached prefix is read again.
pub async fn repair_once(
    client: &dyn AiClient,
    request: &AiRequest,
    invalid: &str,
    errors: &[Issue],
    what: &str,
) -> Result<(MessageResult, LogEntry), GenError> {
    let repair = AiRequest {
        user: repair_prompt(&request.user, invalid, errors, what),
        ..request.clone()
    };
    let response = send(client, repair, &|_| {}).await?;
    let entry = LogEntry {
        level: "warn",
        message: "repair call".to_owned(),
        detail: json!({ "errors": errors }),
    };
    Ok((response, entry))
}

/// What to remove from one block.
#[derive(Default)]
struct Removal<'a> {
    /// Errors that condemn the whole block.
    block: Vec<&'a Issue>,
    /// Errors by assessment item.
    items: BTreeMap<usize, Vec<&'a Issue>>,
}

/// The block, and the assessment item if any, that an error path is under.
fn target(path: &str) -> Option<(usize, Option<usize>)> {
    let mut parts = path.strip_prefix(BLOCKS)?.strip_prefix('/')?.split('/');
    let block = parts.next()?.parse().ok()?;
    let item = match parts.next() {
        Some("activities") => parts.next().and_then(|part| part.parse().ok()),
        _ => None,
    };
    Some((block, item))
}

fn dropped(what: &str, path: String, errors: &[&Issue]) -> LogEntry {
    LogEntry {
        level: "warn",
        message: format!("dropped an invalid {what}"),
        detail: json!({ "path": path, "errors": errors }),
    }
}

/// Removes the blocks and assessment items the errors point into. Errors about block counts are
/// logged and the lesson kept. `Err` means an error is outside the blocks, so nothing that can be
/// removed would fix it; the lesson is then left as it was.
#[allow(clippy::result_unit_err)] // The caller already holds the errors that explain it.
pub fn drop_invalid(lesson: &mut Value, errors: &[Issue]) -> Result<Vec<LogEntry>, ()> {
    let mut log = Vec::new();
    let mut removals: BTreeMap<usize, Removal> = BTreeMap::new();
    for issue in errors {
        if issue.path == BLOCKS {
            log.push(count_warning(issue));
            continue;
        }
        let (block, item) = target(&issue.path).ok_or(())?;
        let removal = removals.entry(block).or_default();
        match item {
            Some(item) => removal.items.entry(item).or_default().push(issue),
            None => removal.block.push(issue),
        }
    }

    let Some(blocks) = lesson.get_mut("blocks").and_then(Value::as_array_mut) else {
        return if removals.is_empty() { Ok(log) } else { Err(()) };
    };
    // Highest index first, so the indexes still to be removed stay valid.
    for (index, removal) in removals.into_iter().rev() {
        let Some(block) = blocks.get_mut(index) else {
            continue;
        };
        let path = format!("{BLOCKS}/{index}");
        if removal.block.is_empty() {
            let Some(items) = block.get_mut("activities").and_then(Value::as_array_mut) else {
                continue;
            };
            for (item, errors) in removal.items.into_iter().rev() {
                if item < items.len() {
                    items.remove(item);
                    log.push(dropped("assessment item", format!("{path}/activities/{item}"), &errors));
                }
            }
            if items.is_empty() {
                blocks.remove(index);
            }
        } else {
            let mut errors = removal.block;
            errors.extend(removal.items.into_values().flatten());
            blocks.remove(index);
            log.push(dropped("block", path, &errors));
        }
    }
    Ok(log)
}

pub(super) fn count_warning(issue: &Issue) -> LogEntry {
    LogEntry {
        level: "warn",
        message: issue.message.clone(),
        detail: json!({ "path": issue.path }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn issue(path: &str) -> Issue {
        Issue {
            path: path.to_owned(),
            message: format!("wrong at {path}"),
        }
    }

    fn lesson() -> Value {
        json!({"blocks": [
            {"kind": "text", "id": 0},
            {"kind": "activity", "id": 1},
            {"kind": "assessment", "id": 2, "activities": [{"id": "a"}, {"id": "b"}, {"id": "c"}]},
            {"kind": "text", "id": 3},
        ]})
    }

    fn ids(lesson: &Value) -> Vec<u64> {
        let blocks = lesson["blocks"].as_array().expect("blocks");
        blocks.iter().filter_map(|block| block["id"].as_u64()).collect()
    }

    fn paths(log: &[LogEntry]) -> Vec<&str> {
        log.iter().filter_map(|entry| entry.detail["path"].as_str()).collect()
    }

    #[test]
    fn the_repair_prompt_names_what_it_repairs() {
        for what in ["lesson", "course plan"] {
            let prompt = repair_prompt("query", "{}", &[issue("/title")], what);

            assert_eq!(
                prompt,
                format!(
                    "query\n\n## Your previous answer, which is invalid\n\n{{}}\n\n## Errors\n\n\
                     - /title: wrong at /title\n\nReturn the whole corrected {what} as JSON."
                )
            );
        }
    }

    #[test]
    fn removes_blocks_and_items_from_the_highest_index_down() {
        let mut lesson = lesson();
        let errors = [
            issue("/blocks/1/activity/options"),
            issue("/blocks/2/activities/0/key"),
            issue("/blocks/2/activities/2"),
            issue("/blocks/1/activity/key"),
        ];

        let log = drop_invalid(&mut lesson, &errors).expect("droppable");

        assert_eq!(ids(&lesson), [0, 2, 3]);
        assert_eq!(lesson["blocks"][1]["activities"], json!([{"id": "b"}]));
        assert_eq!(
            paths(&log),
            ["/blocks/2/activities/2", "/blocks/2/activities/0", "/blocks/1"]
        );
        assert!(log.iter().all(|entry| entry.level == "warn"));
        assert_eq!(log[2].detail["errors"], json!([errors[0], errors[3]]));
    }

    #[test]
    fn an_assessment_with_no_items_left_is_removed() {
        let mut lesson = lesson();
        let errors = [0, 1, 2].map(|item| issue(&format!("/blocks/2/activities/{item}")));

        let log = drop_invalid(&mut lesson, &errors).expect("droppable");

        assert_eq!(ids(&lesson), [0, 1, 3]);
        assert_eq!(log.len(), 3);
    }

    #[test]
    fn another_error_in_an_assessment_removes_the_whole_block_once() {
        let mut lesson = lesson();
        let errors = [issue("/blocks/2/activities/1"), issue("/blocks/2/passThreshold")];

        let log = drop_invalid(&mut lesson, &errors).expect("droppable");

        assert_eq!(ids(&lesson), [0, 1, 3]);
        assert_eq!(paths(&log), ["/blocks/2"]);
    }

    #[test]
    fn count_errors_are_logged_and_the_lesson_kept() {
        let mut kept = lesson();

        let log = drop_invalid(&mut kept, &[issue("/blocks")]).expect("kept");

        assert_eq!(kept, lesson());
        assert_eq!(log.len(), 1);
        assert_eq!((log[0].level, log[0].message.as_str()), ("warn", "wrong at /blocks"));
    }

    #[test]
    fn an_error_outside_the_blocks_cannot_be_dropped() {
        for path in ["", "/", "/title", "/summary", "/objectives/0/key"] {
            let mut kept = lesson();
            let errors = [issue("/blocks/1"), issue(path)];

            assert_eq!(drop_invalid(&mut kept, &errors), Err(()), "{path:?}");
            assert_eq!(kept, lesson(), "{path:?}");
        }
    }
}
