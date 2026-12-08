// Injected into generation prompts. A .ts string, not guide.md: gen-schemas runs under tsx, which cannot import ?raw.
export const generationGuide = `Use short_answer to check that the learner can recall or work out a short, definite answer without seeing choices.
- Ask a question with one right answer: a term, a name, a short phrase or a number. Say what form you expect.
- answerKind "text": list 1 to 10 accepted answers, including common synonyms and spellings. match is { caseSensitive, ignorePunctuation }; set caseSensitive false and ignorePunctuation true unless case or punctuation carries meaning.
- answerKind "number": accepted holds exactly one plain number such as "9.81", with no unit or thousands separators. match is { tolerance, relative, unit? }. relative true makes tolerance a fraction of the value (0.01 is 1%). Put any unit in match.unit and name it in the prompt. allowAiEquivalence must be false.
- maxLength is 1 to 200 characters and must fit every accepted answer.
- Set allowAiEquivalence to true only for text answers that can be phrased correctly in ways you cannot list.`;
