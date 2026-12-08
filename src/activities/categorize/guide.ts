// Injected into generation prompts. A .ts string, not guide.md: gen-schemas runs under tsx, which cannot import ?raw.
export const generationGuide = `Use categorize to check that the learner can tell which group or concept each example belongs to.
- Write 2 to 5 categories with unique keys and short, distinct labels. They must not overlap.
- Write 4 to 16 items with unique keys and different texts. Each belongs in exactly one category: set its categoryKey to that category's key.
- Every category needs at least one item.
- Each item becomes a review card showing its text alone, with the category label as the answer, so it must make sense on its own.
- Mix the items: their order must not give the categories away.
- Prefer new examples that make the learner apply the distinction over ones quoted from the lesson.
- Do not name an item's category in its text.`;
