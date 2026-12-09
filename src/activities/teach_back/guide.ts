// Injected into generation prompts. A .ts string, not guide.md: gen-schemas runs under tsx, which cannot import ?raw.
export const generationGuide = `Use teach_back for a core concept worth explaining in plain words: the learner explains it to a newcomer, which exposes gaps in understanding.
- concept names what to explain. The prompt asks the learner to explain it and names the audience, without giving away the ideas to cover.
- audience is concrete, such as "a curious 12-year-old" or "a colleague from another field".
- mustCover lists 2 to 5 different key ideas a complete explanation includes, each a short claim that can be checked, such as "heavier objects do not fall faster".
- forbiddenJargon lists 0 to 8 different technical terms the lesson used, which the learner must avoid or define. Do not list words the explanation cannot do without in plain language.
- wordRange is [min, max] words with min smaller than max, such as [80, 250].`;
