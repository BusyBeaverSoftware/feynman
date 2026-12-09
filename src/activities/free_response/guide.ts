// Injected into generation prompts. A .ts string, not guide.md: gen-schemas runs under tsx, which cannot import ?raw.
export const generationGuide = `Use free_response to test understanding in the learner's own words: a short written answer of a few sentences to a few paragraphs.
- The prompt asks one clear question that has no single exact answer.
- modelAnswer is a strong answer the learner compares theirs with.
- rubric lists 2 to 6 criteria with different keys. Each is one checkable claim about a good answer. points are whole numbers that add up to the activity's points. Mark required: true for the one or two ideas an answer cannot do without; at least one is required.
- wordRange is [min, max] words with min smaller than max, such as [50, 200]; the answer's length is only advised, never enforced.
- grading is "ai" for most activities. Use "self" for private reflection or when the answer is easy to check against the model answer; the learner then marks each criterion.`;
