//! System prompts. A prompt is the cached prefix of its requests, so each is built only from files
//! compiled into the binary: the same input gives the same bytes.

use std::collections::BTreeMap;

use serde::Deserialize;

const COURSE_LESSON: &str = include_str!("course-lesson.md");
const COURSE_PLAN: &str = include_str!("course-plan.md");
const GRADER: &str = include_str!("grader.md");
const IMAGE_PICK: &str = include_str!("image_pick.md");
const LESSON: &str = include_str!("lesson.md");
const QUICK: &str = include_str!("quick.md");
const REMEDIAL: &str = include_str!("remedial.md");
const VIDEO_PICK: &str = include_str!("video_pick.md");
const VISUALS: &str = include_str!("visuals.md");
const MANIFEST: &str = include_str!("../../../../schemas/generation-manifest.json");

/// The parts of `schemas/generation-manifest.json` the prompts state and the plan check reads.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    depth_levels: BTreeMap<String, Level>,
    activities: Vec<Activity>,
    visual_schemas: VisualSchemas,
}

/// The fields of the visual blocks a lesson request has as JSON strings.
#[derive(Deserialize)]
struct VisualSchemas {
    chart: serde_json::Value,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Level {
    name: String,
    pub(crate) allowed_activity_types: Vec<String>,
    inline_activities: [u32; 2],
    assessment_items: [u32; 2],
    pub(crate) word_range: [u32; 2],
    visuals: [u32; 2],
    worked_examples: [u32; 2],
    max_videos: u32,
    pub(crate) modules: [u32; 2],
    pub(crate) lessons_per_module: [u32; 2],
    pub(crate) course_objectives: [u32; 2],
    pub(crate) final_assessment_items: [u32; 2],
    pub(crate) project: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Activity {
    #[serde(rename = "type")]
    kind: String,
    schema_version: i64,
    generation_guide: String,
    /// The type's fields as a structured-output JSON Schema, stated in the lesson prompts.
    content_schema: serde_json::Value,
}

/// Opens the activity types of a lesson prompt. The lesson request schema has each activity as a
/// string (`schemas/lesson.request.json`), so the fields are stated here instead.
const ENCODED_ACTIVITIES: &str =
    "Write every activity (the `activity` of an activity block, and each item of an assessment's \
`activities`) as a string that holds the activity's JSON object, with exactly the fields of its type below.";

fn manifest() -> Manifest {
    serde_json::from_str(MANIFEST).expect("the generated manifest has the expected shape")
}

/// The bounds of a depth.
///
/// # Panics
///
/// When the manifest has no such depth.
pub(crate) fn level(depth: u8) -> Level {
    let level = manifest().depth_levels.remove(&depth.to_string());
    level.expect("the manifest has this depth")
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

/// The system prompt of every call that picks an image.
pub fn image_pick_system() -> String {
    IMAGE_PICK.to_owned()
}

/// The system prompt of every call that picks a video.
pub fn video_pick_system() -> String {
    VIDEO_PICK.to_owned()
}

/// The system prompt of a depth-1 quick answer.
pub fn quick_system() -> String {
    let [min, max] = manifest().depth_levels["1"].word_range;
    QUICK.replace("{{word_range}}", &format!("{min} to {max}"))
}

/// The system prompt for a lesson of this depth.
///
/// # Panics
///
/// When the manifest has no such depth.
pub fn lesson_system(depth: u8) -> String {
    fill_lesson(LESSON, depth)
}

/// The system prompt for one lesson of a course of this depth.
///
/// # Panics
///
/// When the manifest has no such depth.
pub fn course_lesson_system(depth: u8) -> String {
    fill_lesson(COURSE_LESSON, depth)
}

/// The system prompt of a remedial lesson. Its limits are in the prompt's own words; the activity
/// types are depth 3's.
pub fn remedial_system() -> String {
    fill_lesson(REMEDIAL, 3)
}

/// The system prompt for the plan of a course of this depth.
///
/// # Panics
///
/// When the manifest has no such depth.
pub fn plan_system(depth: u8) -> String {
    let level = level(depth);
    let project = if level.project {
        "This course ends with a capstone project. Give project.brief: one task the learner can only do by \
         combining what the whole course taught. Do not list project in any lesson's plannedActivityTypes: the \
         app places the project in the final lesson."
    } else {
        "This course has no project. Leave the project property out."
    };

    COURSE_PLAN
        .replace("{{depth}}", &depth.to_string())
        .replace("{{depth_name}}", &level.name)
        .replace("{{modules}}", &range(level.modules))
        .replace("{{lessons_per_module}}", &range(level.lessons_per_module))
        .replace("{{course_objectives}}", &range(level.course_objectives))
        .replace("{{final_assessment_items}}", &range(level.final_assessment_items))
        .replace("{{activity_types}}", &level.allowed_activity_types.join(", "))
        .replace("{{word_range}}", &range(level.word_range))
        .replace("{{inline_activities}}", &range(level.inline_activities))
        .replace("{{project_rule}}", project)
}

/// Fills a template that asks for a lesson.
fn fill_lesson(template: &str, depth: u8) -> String {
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
        .map(|activity| {
            format!(
                "### {}\n\n{}\n\nFields, as JSON Schema:\n\n```json\n{}\n```",
                activity.kind, activity.generation_guide, activity.content_schema
            )
        })
        .collect();
    let types = format!("{ENCODED_ACTIVITIES}\n\n{}", types.join("\n\n"));

    template
        .replace("{{depth}}", &depth.to_string())
        .replace("{{depth_name}}", &level.name)
        .replace("{{word_range}}", &range(level.word_range))
        .replace("{{visuals}}", &range(level.visuals))
        .replace("{{inline_activities}}", &range(level.inline_activities))
        .replace("{{assessment_items}}", &range(level.assessment_items))
        .replace("{{worked_examples}}", &range(level.worked_examples))
        .replace("{{max_videos}}", &videos)
        .replace(
            "{{visual_blocks}}",
            &VISUALS.replace("{{chart_schema}}", &manifest.visual_schemas.chart.to_string()),
        )
        // Last: the guides contain `{{…}}` of their own, which must stay as written.
        .replace("{{activity_types}}", &types)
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
    fn the_quick_prompt_is_byte_stable_and_states_the_word_range() {
        assert_eq!(quick_system().as_bytes(), quick_system().as_bytes());
        let prompt = quick_system();
        assert!(prompt.contains("Write 50 to 250 words."), "{prompt}");
        assert!(!prompt.contains("{{"));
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
                    // The request schema has activities as strings, so the fields are stated here.
                    let fields = format!("```json\n{}\n```", activity.content_schema);
                    assert!(prompt.contains(&fields), "{} fields", activity.kind);
                } else {
                    assert!(!prompt.contains(&heading), "depth {depth} lists {}", activity.kind);
                    assert!(!prompt.contains(&activity.generation_guide), "{}", activity.kind);
                }
            }
            assert_eq!(positions.len(), allowed.len());
            assert!(positions.is_sorted());
            assert!(
                prompt.contains(ENCODED_ACTIVITIES),
                "depth {depth} says how to encode activities"
            );
            let chart = format!("```json\n{}\n```", manifest.visual_schemas.chart);
            assert!(prompt.contains(&chart), "depth {depth} states the chart fields");
        }
    }

    #[test]
    fn the_prompt_states_the_depth_and_its_bounds_in_words() {
        let two = lesson_system(2);
        for line in [
            "depth-2 lesson: Explainer.",
            "worked examples): 250 to 500.",
            "(blocks of kind \"diagram\", \"illustration\", \"animation\", \"chart\", \"image\" or \"video\"): 2 to 4.",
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
            "worked examples): 700 to 1400.",
            "(blocks of kind \"diagram\", \"illustration\", \"animation\", \"chart\", \"image\" or \"video\"): 4 to 8.",
            "(blocks of kind \"activity\"): 3 to 6.",
            "inside \"assessment\" blocks): 5 to 8.",
            "Worked examples: 1 to 3.",
            "Videos: at most 1.",
        ] {
            assert!(three.contains(line), "{line}");
        }
    }

    #[test]
    fn the_remedial_prompt_states_its_limits_and_lists_depth_threes_activity_types() {
        let prompt = remedial_system();

        assert_eq!(prompt.as_bytes(), remedial_system().as_bytes());
        for line in [
            "350 to 700.",
            "(blocks of kind \"diagram\", \"illustration\", \"animation\", \"chart\" or \"image\"): 2 to 4.",
            "(blocks of kind \"activity\"): 3 to 5.",
            "Assessment blocks: none.",
            "Worked examples: at most 1.",
            "Labs (code_lab and simulation_lab activities): none.",
            "\n### mcq\n",
        ] {
            assert!(prompt.contains(line), "{line}");
        }
        let (template_part, _) = prompt.split_once("## Activity types").expect("has the section");
        assert!(!template_part.contains("{{"));
    }

    #[test]
    fn the_course_prompts_are_byte_identical_across_calls() {
        for depth in [4, 5] {
            assert_eq!(plan_system(depth).as_bytes(), plan_system(depth).as_bytes());
            assert_eq!(
                course_lesson_system(depth).as_bytes(),
                course_lesson_system(depth).as_bytes()
            );
        }
        assert_ne!(plan_system(4), plan_system(5));
        assert_ne!(course_lesson_system(4), course_lesson_system(5));
    }

    #[test]
    fn the_plan_prompt_states_the_depth_and_its_bounds_in_words() {
        let types = "Planned activity types: only mcq, short_answer, flashcards, fill_blank, categorize, matching, \
                     ordering, teach_back, free_response, simulation_lab, code_lab.";
        let four = plan_system(4);
        for line in [
            "depth-4 course: Mini-course.",
            "Modules: exactly 1.",
            "Lessons in each module: 3 to 6.",
            "Course objectives: 4 to 30.",
            "(finalAssessment.itemCount): 10 to 15.",
            "This course has no project.",
            types,
        ] {
            assert!(four.contains(line), "{line}");
        }

        let five = plan_system(5);
        for line in [
            "depth-5 course: Thorough course.",
            "Modules: 3 to 6.",
            "Lessons in each module: 3 to 5.",
            "Course objectives: 4 to 30.",
            "(finalAssessment.itemCount): 15 to 25.",
            "This course ends with a capstone project.",
            "Do not list project in any lesson's plannedActivityTypes: the app places the project in the final lesson.",
            "Planned activity types: only mcq, short_answer, flashcards, fill_blank, categorize, matching, \
             ordering, teach_back, free_response, simulation_lab, code_lab, project.",
        ] {
            assert!(five.contains(line), "{line}");
        }
        assert!(!four.contains("{{") && !five.contains("{{"));
    }

    #[test]
    fn the_course_lesson_prompt_states_the_bounds_and_the_plans_rules() {
        for depth in [4, 5] {
            let prompt = course_lesson_system(depth);
            for line in [
                &format!("depth-{depth} course"),
                "worked examples): 450 to 1000.",
                "(blocks of kind \"diagram\", \"illustration\", \"animation\", \"chart\", \"image\" or \"video\"): 3 to 6.",
                "(blocks of kind \"activity\"): 2 to 5.",
                "inside \"assessment\" blocks): 3 to 5.",
                "Reuse their keys from the plan exactly",
                "The summary is at most 100 words.",
                "\n### teach_back\n",
            ] {
                assert!(prompt.contains(line), "depth {depth}: {line}");
            }
            let (template_part, _) = prompt.split_once("## Activity types").expect("has the section");
            assert!(!template_part.contains("{{"));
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
