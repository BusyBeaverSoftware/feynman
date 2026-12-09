// Injected into generation prompts. A .ts string, not guide.md: gen-schemas runs under tsx, which cannot import ?raw.
export const generationGuide = `Use project as the capstone of a course: one per course, and only where the lesson asks for it.
- brief describes a task that needs the whole course, in Markdown.
- deliverables lists 1 to 4 things the learner hands in, each with a different key, a description and a kind: "text" (written), "code" or "file".
- rubric lists 3 to 8 criteria with different keys. Each is one checkable claim about good work. points are whole numbers that add up to the activity's points.
- milestones lists 2 to 5 short steps the learner can tick off while working; they are not graded.
- points is 5 to 50; estimatedSeconds is 10 to 14400.`;
