import { describe, expect, it } from "vitest";
import { ACTIVITY_PLUGINS } from "../activities/registry";
import d2 from "../lesson/fixtures/lesson.d2.json";
import d3 from "../lesson/fixtures/lesson.d3.json";
import { lessonSchemaForDepth, type Block, type Lesson } from "../lesson/schema";
import { checkLesson, countWords, DEPTH_LEVELS, REMEDIAL_LEVEL } from "./levels";

const explainer = lessonSchemaForDepth(2).parse(d2);

const withBlocks = (blocks: Block[]): Lesson => ({ ...explainer, blocks });
const words = (count: number): Block => ({ kind: "text", markdown: "word ".repeat(count), narrate: false });
const ofKind = (kind: Block["kind"]) => explainer.blocks.filter((block) => block.kind === kind);
const diagram: Block = { kind: "diagram", mermaid: "flowchart LR", caption: "not counted" };
/** Two activities, one worked example and two diagrams, plus `count` words of text; the other prose is 3 words. */
const explainerOfWords = (count: number) => {
  const fixed: Block = { kind: "worked-example", problem: "p", steps: [{ markdown: "s" }], answer: "a" };
  return withBlocks([...ofKind("activity"), fixed, diagram, diagram, words(count - 3)]);
};

describe("DEPTH_LEVELS", () => {
  const lessonTypes = [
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

  const plan = (
    modules: number[],
    lessonsPerModule: number[],
    courseObjectives: number[],
    finalAssessmentItems: number[],
    project: boolean,
  ) => ({ modules, lessonsPerModule, courseObjectives, finalAssessmentItems, project });
  const unplanned = plan([0, 0], [0, 0], [0, 0], [0, 0], false);
  const planBounds = {
    1: unplanned,
    2: unplanned,
    3: unplanned,
    4: plan([1, 1], [3, 6], [4, 30], [10, 15], false),
    5: plan([3, 6], [3, 5], [4, 30], [15, 25], true),
  };

  it.each([
    [1, "Quick direct answer", [], [0, 0], [0, 0], [50, 250], [0, 1], [0, 0], 0, [0, 0], false, false],
    [
      2,
      "Explainer",
      ["mcq", "short_answer", "fill_blank", "flashcards"],
      [2, 3],
      [0, 0],
      [250, 500],
      [2, 4],
      [1, 1],
      0,
      [0, 0],
      false,
      false,
    ],
    [3, "Lesson", lessonTypes, [3, 6], [5, 8], [700, 1400], [4, 8], [1, 3], 1, [0, 1], false, false],
    [4, "Mini-course", lessonTypes, [2, 5], [3, 5], [450, 1000], [3, 6], [0, 3], 1, [0, 1], true, true],
    [
      5,
      "Thorough course",
      [...lessonTypes, "project"],
      [2, 5],
      [3, 5],
      [450, 1000],
      [3, 6],
      [0, 3],
      1,
      [0, 1],
      true,
      true,
    ],
  ] as const)(
    "holds the spec's values for depth %i",
    (depth, name, types, inline, assessment, wordRange, visuals, worked, maxVideos, labs, reviewDefault, adaptive) => {
      const { structure, ...level } = DEPTH_LEVELS[depth];
      expect(structure).not.toBe("");
      expect(level).toEqual({
        depth,
        name,
        allowedActivityTypes: types,
        inlineActivities: inline,
        assessmentItems: assessment,
        wordRange,
        visuals,
        workedExamples: worked,
        maxVideos,
        labs,
        reviewDefault,
        adaptive,
        ...planBounds[depth],
      });
    },
  );

  it("allows project in depth 5 only", () => {
    for (const depth of [1, 2, 3, 4] as const) {
      expect(DEPTH_LEVELS[depth].allowedActivityTypes).not.toContain("project");
    }
    expect(DEPTH_LEVELS[5].allowedActivityTypes).toContain("project");
  });

  it("allows only registered activity types", () => {
    const registered = ACTIVITY_PLUGINS.map((plugin) => plugin.type);
    for (const level of Object.values(DEPTH_LEVELS)) {
      expect(registered).toEqual(expect.arrayContaining([...level.allowedActivityTypes]));
    }
  });
});

describe("checkLesson", () => {
  it("accepts a lesson inside every bound", () => {
    expect(checkLesson(explainer, 2)).toEqual({ errors: [], warnings: [] });
    expect(checkLesson(lessonSchemaForDepth(3).parse(d3), 3)).toEqual({ errors: [], warnings: [] });
  });

  it("rejects 5 inline activities at depth 2", () => {
    const activities = ofKind("activity");
    const lesson = withBlocks([...explainer.blocks, ...activities, ...activities.slice(0, 1)]);
    expect(checkLesson(lesson, 2).errors).toEqual([
      { path: "/blocks", message: "Depth 2 needs 2 to 3 inline activities, not 5." },
    ]);
  });

  it("counts assessment items across blocks, and videos", () => {
    const [block] = ofKind("activity");
    if (block?.kind !== "activity") throw new Error("the fixture has no activity");
    const assessment: Block = { kind: "assessment", title: "t", activities: [block.activity], passThreshold: 0.7 };
    const video: Block = { kind: "video", request: { query: "q", maxMinutes: 5, why: "w" } };

    expect(checkLesson(withBlocks([...explainer.blocks, assessment, assessment, video]), 2).errors).toEqual([
      { path: "/blocks", message: "Depth 2 needs 0 assessment items, not 2." },
      { path: "/blocks", message: "Depth 2 allows 0 videos, not 1." },
    ]);
  });

  it("points at an activity type the depth does not allow", () => {
    const [block] = ofKind("activity");
    if (block?.kind !== "activity") throw new Error("the fixture has no activity");
    const matching = { ...block.activity, type: "matching" };
    const lesson = withBlocks([
      { kind: "activity", activity: matching },
      block,
      { kind: "assessment", title: "t", activities: [matching], passThreshold: 0.7 },
      diagram,
      diagram,
    ]);

    expect(checkLesson(lesson, 2).errors.map((issue) => issue.path)).toEqual([
      "/blocks",
      "/blocks/0/activity/type",
      "/blocks/2/activities/0/type",
    ]);
  });

  describe("labs", () => {
    const lessonOfDepth3 = lessonSchemaForDepth(3).parse(d3);
    /** The depth-3 fixture with its first inline activities turned into these types, so every count stays in bounds. */
    const withTypes = (...types: string[]): Lesson => {
      const queue = [...types];
      const blocks = lessonOfDepth3.blocks.map((block): Block => {
        const type = block.kind === "activity" ? queue.shift() : undefined;
        return block.kind === "activity" && type ? { ...block, activity: { ...block.activity, type } } : block;
      });
      expect(queue).toEqual([]);
      return { ...lessonOfDepth3, blocks };
    };
    const tooMany = { path: "/blocks", message: "Depth 3 needs 0 to 1 labs, not 2." };

    it("rejects code_lab at depth 2", () => {
      const [block] = ofKind("activity");
      if (block?.kind !== "activity") throw new Error("the fixture has no activity");
      const lab: Block = { kind: "activity", activity: { ...block.activity, type: "code_lab" } };

      expect(checkLesson(withBlocks([lab, block]), 2).errors).toEqual([
        {
          path: "/blocks",
          message:
            "Depth 2 needs at least 2 visuals (diagram, illustration, animation, chart, image or video blocks), not 0.",
        },
        { path: "/blocks", message: "Depth 2 needs 0 labs, not 1." },
        { path: "/blocks/0/activity/type", message: 'Depth 2 does not allow "code_lab" activities.' },
      ]);
    });

    it.each(["code_lab", "simulation_lab"])("accepts one %s at depth 3", (type) => {
      expect(checkLesson(withTypes(type), 3).errors).toEqual([]);
    });

    it("rejects a code_lab and a simulation_lab in one depth-3 lesson", () => {
      expect(checkLesson(withTypes("code_lab", "simulation_lab"), 3).errors).toEqual([tooMany]);
    });

    it("counts a lab in an assessment", () => {
      const lesson = withTypes("code_lab");
      const blocks = lesson.blocks.map((block): Block => {
        if (block.kind !== "assessment") return block;
        const activities = block.activities.map((activity, i) =>
          i === 0 ? { ...activity, type: "simulation_lab" } : activity,
        );
        return { ...block, activities };
      });

      expect(checkLesson({ ...lesson, blocks }, 3).errors).toEqual([tooMany]);
    });
  });

  it("warns about a 200-word lesson without raising an error", () => {
    expect(checkLesson(explainerOfWords(200), 2)).toEqual({
      errors: [],
      warnings: [{ path: "/blocks", message: "Depth 2 aims for 250 to 500 words, not 200." }],
    });
  });

  it.each([
    [212, 1],
    [213, 0],
    [575, 0],
    [576, 1],
  ])("allows 15%% either side of the word range: %i words", (count, warnings) => {
    expect(checkLesson(explainerOfWords(count), 2).warnings).toHaveLength(warnings);
  });

  it("counts text, callouts and worked examples, not activities or captions", () => {
    const lesson = withBlocks([
      ...ofKind("activity"),
      { kind: "callout", tone: "warning", markdown: "one two" },
      { kind: "diagram", mermaid: "flowchart LR", caption: "not counted" },
      { kind: "worked-example", problem: "three", steps: [{ markdown: "four" }], answer: "five" },
      { kind: "text", markdown: "six\n\nseven", narrate: false },
    ]);
    expect(checkLesson(lesson, 2).warnings[0]?.message).toContain("not 7.");
  });

  it.each([
    [2, 1, 1],
    [2, 2, 0],
    [3, 3, 1],
    [3, 4, 0],
  ] as const)("at depth %i, %i visuals give %i errors", (depth, count, errors) => {
    const image: Block = {
      kind: "image",
      request: { query: "q", alt: "a", purpose: "factual", allowGenerated: false },
    };
    const visuals = [diagram, image, diagram, diagram].slice(0, count);
    const lesson = depth === 2 ? explainerOfWords(400) : lessonSchemaForDepth(3).parse(d3);
    const others = lesson.blocks.filter((block) => !["diagram", "image", "video"].includes(block.kind));
    const result = checkLesson(withBlocks([...others, ...visuals]), depth);
    expect(result.errors.filter((issue) => issue.message.includes("visuals"))).toHaveLength(errors);
  });

  it("names the minimum when there are too few visuals", () => {
    expect(checkLesson(withBlocks([...ofKind("activity"), words(400)]), 2).errors).toEqual([
      {
        path: "/blocks",
        message:
          "Depth 2 needs at least 2 visuals (diagram, illustration, animation, chart, image or video blocks), not 0.",
      },
    ]);
  });

  it("warns about the number of worked examples", () => {
    const lesson = withBlocks([...ofKind("activity"), diagram, diagram, words(400)]);
    expect(checkLesson(lesson, 2).warnings).toEqual([
      { path: "/blocks", message: "Depth 2 aims for 1 worked examples, not 0." },
    ]);
  });
});

describe("countWords", () => {
  it("counts runs of non-space characters", () => {
    expect(countWords("")).toBe(0);
    expect(countWords("  a **b**\n c-d ")).toBe(3);
  });
});

describe("REMEDIAL_LEVEL", () => {
  const activity = ofKind("activity")[0] as Block;
  const remedial = (activities: number, wordCount: number) =>
    withBlocks([...Array.from({ length: activities }, () => activity), diagram, diagram, words(wordCount)]);

  it("is depth 3 with the remedial limits", () => {
    expect(REMEDIAL_LEVEL).toEqual({
      ...DEPTH_LEVELS[3],
      inlineActivities: [3, 5],
      assessmentItems: [0, 0],
      wordRange: [350, 700],
      visuals: [2, 4],
      workedExamples: [0, 1],
      labs: [0, 0],
      maxVideos: 0,
    });
  });

  it("accepts 3 activities and 500 words", () => {
    expect(checkLesson(remedial(3, 500), 3, REMEDIAL_LEVEL)).toEqual({ errors: [], warnings: [] });
  });

  it("rejects 2 inline activities", () => {
    expect(checkLesson(remedial(2, 500), 3, REMEDIAL_LEVEL).errors).toEqual([
      { path: "/blocks", message: "Depth 3 needs 3 to 5 inline activities, not 2." },
    ]);
  });

  it("warns about 1,000 words without an error", () => {
    const result = checkLesson(remedial(3, 1000), 3, REMEDIAL_LEVEL);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([{ path: "/blocks", message: "Depth 3 aims for 350 to 700 words, not 1000." }]);
  });
});
