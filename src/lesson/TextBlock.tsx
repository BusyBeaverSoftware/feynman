// A prose block of a lesson.
import { Markdown } from "./Markdown";
import type { Block } from "./schema";

export function TextBlock({ block }: { block: Extract<Block, { kind: "text" }> }) {
  return <Markdown text={block.markdown} />;
}
