// Injected into generation prompts. A .ts string, not guide.md: gen-schemas runs under tsx, which cannot import ?raw.
export const generationGuide = `Use fill_blank to check that the learner can recall key terms or values in context.
- template: one or more full sentences in plain text, ending in punctuation, with 1 to 8 blanks written {{key}}. Each sentence becomes a review card, so it must make sense on its own.
- Write exactly one blank per token, with the same key. Never use a key twice.
- Blank out the idea being tested, not filler words, and leave enough context that only one answer fits.
- accepted: every correct spelling and synonym; the first is shown as the answer. Keep answers short, one to three words.
- caseSensitive: true only when case changes the meaning (code, symbols, units).
- choices: omit for a typed answer. For a dropdown, list every accepted answer, spelled exactly, plus plausible wrong ones.
- Do not give an answer away in the prompt or elsewhere in the template.`;
