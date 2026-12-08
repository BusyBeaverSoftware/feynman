// Injected into generation prompts. A .ts string, not guide.md: gen-schemas runs under tsx, which cannot import ?raw.
export const generationGuide = `Use flashcards for facts the learner should recall from memory: terms, definitions, symbols, dates, formulas.
- Write 3 to 30 cards with unique keys.
- One idea per card. The front asks for one thing and has one clear answer; the back gives it briefly.
- Neither side may be empty. Do not give the answer away on the front.
- Add a mnemonic only when it really helps recall.
- The prompt says what the deck covers.
- Always set hints to an empty array: flashcards have no hints.`;
