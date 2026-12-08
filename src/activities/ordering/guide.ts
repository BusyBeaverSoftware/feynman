// Injected into generation prompts. A .ts string, not guide.md: gen-schemas runs under tsx, which cannot import ?raw.
export const generationGuide = `Use ordering to check that the learner knows a sequence: steps of a process, events in time, stages, or lines of code (a Parsons problem).
- List 3 to 10 items in the CORRECT order. The app shuffles them for display.
- Give every item a unique key. Do not let the key or the text give away the position: no "1.", "Step 2" or "finally".
- Make the prompt say what the order is by, such as "from first to last" or "from smallest to largest".
- Only one order may be right. Do not include items that could swap places without being wrong.
- No two items may have the same text, even with different indentation. Merge lines such as repeated closing braces into a neighbouring item.
- Keep each item short: one step or one line.
- Set monospace to true for code lines, keeping their indentation; otherwise false.`;
