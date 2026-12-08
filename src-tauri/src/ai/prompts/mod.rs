//! System prompts. A prompt is the cached prefix of its requests, so each is built only from files
//! compiled into the binary: the same input gives the same bytes.

use std::collections::BTreeMap;

use serde::Deserialize;

const GRADER: &str = include_str!("grader.md");
const LESSON: &str = include_str!("lesson.md");
const MANIFEST: &str = include_str!("../../../../schemas/generation-manifest.json");

/// The parts of `schemas/generation-manifest.json` the prompts state.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    depth_levels: BTreeMap<String, Level>,
    activities: Vec<Activity>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Level {
    name: String,
    allowed_activity_types: Vec<String>,
    inline_activities: [u32; 2],
    assessment_items: [u32; 2],
    word_range: [u32; 2],
    worked_examples: [u32; 2],
    max_videos: u32,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Activity {
    #[serde(rename = "type")]
    kind: String,
    schema_version: i64,
    generation_guide: String,
}

fn manifest() -> Manifest {
    serde_json::from_str(MANIFEST).expect("the generated manifest has the expected shape")
}

/// The content schema version of an activity type, or `None` for an unknown type.
pub fn activity_schema_version(kind: &str) -> Option<i64> {
    let activity = manifest().activities.into_iter().find(|activity| activity.kind == kind);
    activity.map(|activity| activity.schema_version)
}

fn range([min, max]: [u32; 2]) -> String {
    match (min, max) {
        (_, 0) => "none".to_owned(),
        _ if min == max => format!("exactly {min}"),
        _ => format!("{min} to {max}"),
    }
}

/// The system prompt of every grading call.
pub fn grader_system() -> String {
    GRADER.to_owned()
}

/// The system prompt for a lesson of this depth.
///
/// # Panics
///
/// When the manifest has no such depth.
pub fn lesson_system(depth: u8) -> String {
    let manifest = manifest();
    let level = &manifest.depth_levels[&depth.to_string()];
    let videos = match level.max_videos {
        0 => "none".to_owned(),
        max => format!("at most {max}"),
    };
    let types: Vec<String> = manifest
        .activities
        .iter()
        .filter(|activity| level.allowed_activity_types.contains(&activity.kind))
        .map(|activity| format!("### {}\n\n{}", activity.kind, activity.generation_guide))
        .collect();

    LESSON
        .replace("{{depth}}", &depth.to_string())
        .replace("{{depth_name}}", &level.name)
        .replace("{{word_range}}", &range(level.word_range))
        .replace("{{inline_activities}}", &range(level.inline_activities))
        .replace("{{assessment_items}}", &range(level.assessment_items))
        .replace("{{worked_examples}}", &range(level.worked_examples))
        .replace("{{max_videos}}", &videos)
        // Last: the guides contain `{{…}}` of their own, which must stay as written.
        .replace("{{activity_types}}", &types.join("\n\n"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_prompt_for_a_depth_is_byte_identical_across_calls() {
        for depth in [2, 3] {
            assert_eq!(lesson_system(depth).as_bytes(), lesson_system(depth).as_bytes());
        }
        assert_ne!(lesson_system(2), lesson_system(3));
    }

    #[test]
    fn the_prompt_lists_only_the_allowed_types_and_their_guides_in_manifest_order() {
        let manifest = manifest();
        for depth in [2_u8, 3] {
            let prompt = lesson_system(depth);
            let allowed = &manifest.depth_levels[&depth.to_string()].allowed_activity_types;
            let mut positions = Vec::new();
            for activity in &manifest.activities {
                let heading = format!("\n### {}\n", activity.kind);
                if allowed.contains(&activity.kind) {
                    positions.push(prompt.find(&heading).expect("an allowed type is listed"));
                    assert!(prompt.contains(&activity.generation_guide), "{}", activity.kind);
                } else {
                    assert!(!prompt.contains(&heading), "depth {depth} lists {}", activity.kind);
                    assert!(!prompt.contains(&activity.generation_guide), "{}", activity.kind);
                }
            }
            assert_eq!(positions.len(), allowed.len());
            assert!(positions.is_sorted());
        }
    }

    #[test]
    fn the_prompt_states_the_depth_and_its_bounds_in_words() {
        let two = lesson_system(2);
        for line in [
            "depth-2 lesson: Explainer.",
            "worked examples): 400 to 900.",
            "(blocks of kind \"activity\"): 2 to 3.",
            "inside \"assessment\" blocks): none.",
            "Worked examples: exactly 1.",
            "Videos: none.",
        ] {
            assert!(two.contains(line), "{line}");
        }

        let three = lesson_system(3);
        for line in [
            "depth-3 lesson: Lesson.",
            "worked examples): 1500 to 3000.",
            "(blocks of kind \"activity\"): 3 to 6.",
            "inside \"assessment\" blocks): 5 to 8.",
            "Worked examples: 1 to 3.",
            "Videos: at most 1.",
        ] {
            assert!(three.contains(line), "{line}");
        }
    }

    #[test]
    fn every_template_placeholder_is_filled_and_guide_braces_are_kept() {
        let prompt = lesson_system(2);
        let (template_part, guides) = prompt.split_once("## Activity types").expect("has the section");
        assert!(!template_part.contains("{{"));
        assert!(guides.contains("{{key}}"));
    }
}
