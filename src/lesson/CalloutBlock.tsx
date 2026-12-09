// An aside that names its tone in words, so that the meaning does not depend on styling.
import { Markdown } from "./Markdown";
import type { Block } from "./schema";

type Callout = Extract<Block, { kind: "callout" }>;

const TONE_WORDS: Record<Callout["tone"], string> = {
  "key-idea": "Key idea",
  warning: "Warning",
  analogy: "Analogy",
  misconception: "Misconception",
};

export function CalloutBlock({ block }: { block: Callout }) {
  return (
    <aside>
      <p>
        <strong>{TONE_WORDS[block.tone]}</strong>
      </p>
      <Markdown text={block.markdown} />
    </aside>
  );
}
