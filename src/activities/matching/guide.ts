// Injected into generation prompts. A .ts string, not guide.md: gen-schemas runs under tsx, which cannot import ?raw.
export const generationGuide = `Use matching to check that the learner can connect related items: terms and definitions, causes and effects, symbols and meanings.
- Write 3 to 8 left items. Keep all left items of one kind and all right items of one kind.
- Write as many right items as left items, plus up to 3 plausible distractors.
- pairs holds [leftKey, rightKey] arrays: exactly one pair per left item, and no right item in two pairs.
- Keys are unique within their list. Texts are short and different from one another.
- Each left item must have only one defensible match.
- Items are shown in the order written, so mix up the right list: its order must not mirror the left list.`;
