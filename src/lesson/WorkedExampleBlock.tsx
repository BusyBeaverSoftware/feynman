// A solved problem: the question, the steps in order, then the answer.
import { Markdown } from "./Markdown";
import type { Block } from "./schema";

export function WorkedExampleBlock({ block }: { block: Extract<Block, { kind: "worked-example" }> }) {
  return (
    <section aria-label="Worked example">
      <Markdown text={block.problem} />
      <ol>
        {block.steps.map((step, index) => (
          <li key={index}>
            <Markdown text={step.markdown} />
          </li>
        ))}
      </ol>
      <p>
        <strong>Answer</strong>
      </p>
      <Markdown text={block.answer} />
    </section>
  );
}
