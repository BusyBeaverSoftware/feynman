// Fill-in-the-blank grading (spec: Scope & Budget » Activity: fill in the blank).
import { applyHintPenalty, outcomeFor } from "../core/scoring";
import type { GradeResult, ItemResult } from "../core/types";
import { TOKEN, type FillBlankContent, type FillBlankResponse } from "./schema";

type Blank = FillBlankContent["blanks"][number];

const SENTENCE_BREAK = /(?<=[.!?])\s+/;

function normalise(value: string, caseSensitive: boolean): string {
  const collapsed = value.trim().replace(/\s+/g, " ");
  return caseSensitive ? collapsed : collapsed.toLowerCase();
}

/** The sentence holding the blank, shown as ____, with every other blank filled in. */
function reviewFront(content: FillBlankContent, blank: Blank): string {
  const token = `{{${blank.key}}}`;
  const sentences = content.template.split(SENTENCE_BREAK);
  // validate() guarantees the token; without it the whole template is shown.
  const sentence = sentences.find((piece) => piece.includes(token)) ?? content.template;
  const answers = new Map(content.blanks.map((other) => [other.key, other.accepted[0]]));
  answers.set(blank.key, "____");
  return sentence.replace(TOKEN, (match, key: string) => answers.get(key) ?? match);
}

export function gradeFillBlank(content: FillBlankContent, response: FillBlankResponse, hintsUsed: number): GradeResult {
  const items: ItemResult[] = content.blanks.map((blank) => {
    const value = normalise(response.values[blank.key] ?? "", blank.caseSensitive);
    const correct = blank.accepted.some((answer) => normalise(answer, blank.caseSensitive) === value);
    return { itemKey: blank.key, score: correct ? 1 : 0, correct };
  });
  const matched = items.filter((item) => item.correct).length;
  const rawScore = matched / items.length;
  const score = applyHintPenalty(rawScore, hintsUsed);

  return {
    rawScore,
    score,
    outcome: outcomeFor(rawScore, score),
    items,
    feedback: `${String(matched)} of ${String(items.length)} blanks correct.`,
    grader: "deterministic",
    reviewSeeds: content.blanks.map((blank) => ({
      itemKey: blank.key,
      front: reviewFront(content, blank),
      back: blank.accepted.slice(0, 1).join(""), // the schema guarantees a first accepted answer
    })),
  };
}
