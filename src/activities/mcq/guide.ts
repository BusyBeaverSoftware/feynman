// Injected into generation prompts. A .ts string, not guide.md: gen-schemas runs under tsx, which cannot import ?raw.
export const generationGuide = `Use mcq to check that the learner can recognise a correct idea or tell it apart from a likely mistake.
- Ask one clear question. The prompt must make sense before the options are read.
- Write 2 to 6 options with unique keys and different texts. Make every distractor plausible: base it on a real misconception, and keep options alike in length and style.
- Give every option a rationale that says why it is right or wrong.
- multipleCorrect false: exactly one correct option. multipleCorrect true: at least one correct and at least one wrong.
- Never write "all of the above" or "none of the above".
- For true/false, use two options, "True" and "False".
- Set shuffle to true unless the options have a natural order (numbers, steps, True/False).`;
