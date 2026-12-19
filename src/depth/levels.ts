// The five depth levels as data, and the checks a generated lesson must pass against them
// (spec: Scope & Budget » Depth levels). Runs in the webview and is copied into schemas/generation-manifest.json.
import type { ActivityContentBase, DepthLevel, ValidationIssue } from "../activities/core/types";
import type { Block, Lesson } from "../lesson/schema";

export interface DepthLevelSpec {
  depth: DepthLevel;
  name: string;
  structure: string;
  allowedActivityTypes: readonly string[];
  inlineActivities: [number, number];
  assessmentItems: [number, number];
  wordRange: [number, number];
  /** Diagram, image and video blocks: the lesson shows more than it tells. */
  visuals: [number, number];
  workedExamples: [number, number];
  maxVideos: number;
  labs: [number, number];
  reviewDefault: boolean;
  adaptive: boolean;
  // The course plan's bounds: depths 4 and 5 only.
  modules: [number, number];
  lessonsPerModule: [number, number];
  courseObjectives: [number, number];
  finalAssessmentItems: [number, number];
  project: boolean;
}

// Only registered types are listed; each new activity type adds itself here.
const EXPLAINER_TYPES = ["mcq", "short_answer", "fill_blank", "flashcards"];
const LESSON_TYPES = [
  "mcq",
  "short_answer",
  "flashcards",
  "fill_blank",
  "categorize",
  "matching",
  "ordering",
  "teach_back",
  "free_response",
  "simulation_lab",
  "code_lab",
];
/** Only depth 5 has a project: the capstone, placed in the course's last lesson. */
const THOROUGH_TYPES = [...LESSON_TYPES, "project"];

/** Depths 1 to 3 are not planned as courses. */
const noPlan = {
  modules: [0, 0],
  lessonsPerModule: [0, 0],
  courseObjectives: [0, 0],
  finalAssessmentItems: [0, 0],
  project: false,
} satisfies Partial<DepthLevelSpec>;

// For depths 4 and 5 the activity, word and media bounds are per lesson.
const miniCourse: DepthLevelSpec = {
  depth: 4,
  name: "Mini-course",
  structure: "1 module of 3–6 lessons, each 450–1,000 words and 3–6 visuals",
  allowedActivityTypes: LESSON_TYPES,
  inlineActivities: [2, 5],
  assessmentItems: [3, 5],
  wordRange: [450, 1000],
  visuals: [3, 6],
  workedExamples: [0, 3], // PLACEHOLDER: the spec gives no count (DECISIONS.md, #59)
  maxVideos: 1,
  labs: [0, 1],
  reviewDefault: true,
  adaptive: true,
  modules: [1, 1],
  lessonsPerModule: [3, 6],
  courseObjectives: [4, 30],
  finalAssessmentItems: [10, 15],
  project: false,
};

export const DEPTH_LEVELS: Record<DepthLevel, DepthLevelSpec> = {
  1: {
    depth: 1,
    name: "Quick direct answer",
    structure: "50–250 words, no headings beyond one",
    allowedActivityTypes: [],
    inlineActivities: [0, 0],
    assessmentItems: [0, 0],
    wordRange: [50, 250],
    visuals: [0, 1],
    workedExamples: [0, 0],
    maxVideos: 0,
    labs: [0, 0],
    reviewDefault: false,
    adaptive: false,
    ...noPlan,
  },
  2: {
    depth: 2,
    name: "Explainer",
    structure: "One page, 250–500 words, 2–4 visuals, one worked example",
    allowedActivityTypes: EXPLAINER_TYPES,
    inlineActivities: [2, 3],
    assessmentItems: [0, 0],
    wordRange: [250, 500],
    visuals: [2, 4],
    workedExamples: [1, 1],
    maxVideos: 0,
    labs: [0, 0],
    reviewDefault: false,
    adaptive: false,
    ...noPlan,
  },
  3: {
    depth: 3,
    name: "Lesson",
    structure: "One lesson, 3–6 sections, 700–1,400 words, 4–8 visuals, 1–3 worked examples",
    allowedActivityTypes: LESSON_TYPES,
    inlineActivities: [3, 6],
    assessmentItems: [5, 8],
    wordRange: [700, 1400],
    visuals: [4, 8],
    workedExamples: [1, 3],
    maxVideos: 1,
    labs: [0, 1],
    reviewDefault: false,
    adaptive: false,
    ...noPlan,
  },
  4: miniCourse,
  5: {
    ...miniCourse,
    depth: 5,
    name: "Thorough course",
    allowedActivityTypes: THOROUGH_TYPES,
    structure: "3–6 modules of 3–5 lessons (9–30 lessons)",
    adaptive: true,
    modules: [3, 6],
    lessonsPerModule: [3, 5],
    finalAssessmentItems: [15, 25],
    project: true,
  },
};

/**
 * A remedial lesson is a short depth-3 lesson (spec: Assessments, mastery and adaptive suggestions): the depth-3 schema
 * with its own limits, in any course. No assessment, no lab, no video.
 */
export const REMEDIAL_LEVEL: DepthLevelSpec = {
  ...DEPTH_LEVELS[3],
  inlineActivities: [3, 5],
  assessmentItems: [0, 0],
  wordRange: [350, 700],
  visuals: [2, 4],
  workedExamples: [0, 1],
  labs: [0, 0],
  maxVideos: 0,
};

const WORD_TOLERANCE = 0.15;
/** The activity types that count towards a level's `labs`. */
const LAB_TYPES = ["code_lab", "simulation_lab"];

/** The block kinds that count as visuals. */
const VISUAL_KINDS: ReadonlySet<string> = new Set(["diagram", "image", "video", "chart", "illustration", "animation"]);

export function countWords(text: string): number {
  return text.match(/\S+/g)?.length ?? 0;
}

/** Every activity in the lesson, inline and in assessments, with its JSON pointer. */
export function listActivities(lesson: Lesson): { activity: ActivityContentBase<string>; path: string }[] {
  return lesson.blocks.flatMap((block, i) => {
    const path = `/blocks/${String(i)}`;
    if (block.kind === "activity") return [{ activity: block.activity, path: `${path}/activity` }];
    if (block.kind !== "assessment") return [];
    return block.activities.map((activity, j) => ({ activity, path: `${path}/activities/${String(j)}` }));
  });
}

/** The prose a block counts towards the word range. Activity text is not counted. */
function blockProse(block: Block): string[] {
  switch (block.kind) {
    case "text":
    case "callout":
      return [block.markdown];
    case "worked-example":
      return [block.problem, ...block.steps.map((step) => step.markdown), block.answer];
    default:
      return [];
  }
}

const outside = (value: number, [min, max]: [number, number]) => value < min || value > max;
const range = ([min, max]: [number, number]) => (min === max ? String(min) : `${String(min)} to ${String(max)}`);

/** Errors are repaired by one more model call; warnings are only logged. */
export function checkLesson(
  lesson: Lesson,
  depth: DepthLevel,
  level: DepthLevelSpec = DEPTH_LEVELS[depth],
): { errors: ValidationIssue[]; warnings: ValidationIssue[] } {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];
  const at = (message: string): ValidationIssue => ({ path: "/blocks", message });

  let inline = 0;
  let assessed = 0;
  let videos = 0;
  let workedExamples = 0;
  let visuals = 0;
  for (const block of lesson.blocks) {
    if (VISUAL_KINDS.has(block.kind)) visuals += 1;
    if (block.kind === "activity") inline += 1;
    if (block.kind === "assessment") assessed += block.activities.length;
    if (block.kind === "video") videos += 1;
    if (block.kind === "worked-example") workedExamples += 1;
  }

  if (outside(inline, level.inlineActivities)) {
    errors.push(
      at(`Depth ${String(depth)} needs ${range(level.inlineActivities)} inline activities, not ${String(inline)}.`),
    );
  }
  if (outside(assessed, level.assessmentItems)) {
    errors.push(
      at(`Depth ${String(depth)} needs ${range(level.assessmentItems)} assessment items, not ${String(assessed)}.`),
    );
  }
  // Too few visuals is an error, so the repair call adds them; too many is fine.
  if (visuals < level.visuals[0]) {
    errors.push(
      at(
        `Depth ${String(depth)} needs at least ${String(level.visuals[0])} visuals (diagram, illustration, animation, chart, image or video blocks), not ${String(visuals)}.`,
      ),
    );
  }
  if (videos > level.maxVideos) {
    errors.push(at(`Depth ${String(depth)} allows ${String(level.maxVideos)} videos, not ${String(videos)}.`));
  }
  const activities = listActivities(lesson);
  const labs = activities.filter(({ activity }) => LAB_TYPES.includes(activity.type)).length;
  if (outside(labs, level.labs)) {
    errors.push(at(`Depth ${String(depth)} needs ${range(level.labs)} labs, not ${String(labs)}.`));
  }
  for (const { activity, path } of activities) {
    if (!level.allowedActivityTypes.includes(activity.type)) {
      errors.push({
        path: `${path}/type`,
        message: `Depth ${String(depth)} does not allow "${activity.type}" activities.`,
      });
    }
  }

  const words = countWords(lesson.blocks.flatMap(blockProse).join(" "));
  const [minWords, maxWords] = level.wordRange;
  if (words < minWords * (1 - WORD_TOLERANCE) || words > maxWords * (1 + WORD_TOLERANCE)) {
    warnings.push(at(`Depth ${String(depth)} aims for ${range(level.wordRange)} words, not ${String(words)}.`));
  }
  if (outside(workedExamples, level.workedExamples)) {
    warnings.push(
      at(
        `Depth ${String(depth)} aims for ${range(level.workedExamples)} worked examples, not ${String(workedExamples)}.`,
      ),
    );
  }

  return { errors, warnings };
}
