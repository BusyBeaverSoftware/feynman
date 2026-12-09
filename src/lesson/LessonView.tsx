// The reader column: a lesson's blocks, in order.
import { useRef, type ReactNode } from "react";
import type { ActivityContentBase } from "../activities/core/types";
import { useShortcut } from "../keyboard/useShortcut";
import { AssessmentBlock } from "./AssessmentBlock";
import { CalloutBlock } from "./CalloutBlock";
import { DiagramBlock } from "./DiagramBlock";
import type { Block, Lesson } from "./schema";
import { TextBlock } from "./TextBlock";
import { WorkedExampleBlock } from "./WorkedExampleBlock";

type RenderActivity = (activity: ActivityContentBase<string>) => ReactNode;

function renderBlock(block: Block, renderActivity: RenderActivity): ReactNode {
  switch (block.kind) {
    case "text":
      return <TextBlock block={block} />;
    case "callout":
      return <CalloutBlock block={block} />;
    case "worked-example":
      return <WorkedExampleBlock block={block} />;
    case "activity":
      return renderActivity(block.activity);
    case "assessment":
      return <AssessmentBlock block={block} renderActivity={renderActivity} />;
    case "diagram":
      return <DiagramBlock mermaid={block.mermaid} caption={block.caption} />;
    case "image":
    case "video":
      return null; // EPIC-05 renders media
  }
}

export function LessonView({ lesson, renderActivity }: { lesson: Lesson; renderActivity: RenderActivity }) {
  const article = useRef<HTMLElement>(null);

  /** Focuses the block `step` away from the one holding focus, or the first block when none does. */
  function moveFocus(step: 1 | -1) {
    const blocks = Array.from(article.current?.querySelectorAll<HTMLElement>("[data-block]") ?? []);
    const current = blocks.findIndex((block) => block.contains(document.activeElement));
    const next = blocks[current === -1 ? 0 : current + step];
    next?.focus();
    // jsdom has no scrollIntoView.
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    next?.scrollIntoView?.({ block: "nearest" });
  }

  useShortcut("next-block", () => {
    moveFocus(1);
  });
  useShortcut("prev-block", () => {
    moveFocus(-1);
  });

  return (
    // The measure of the reading column (spec: Style & Feel » Feel and comparables).
    <article ref={article} style={{ maxWidth: "72ch" }}>
      <h1>{lesson.title}</h1>
      {lesson.blocks.map((block, index) => {
        const rendered = renderBlock(block, renderActivity);
        // A block that shows nothing must not be a stop for J and K.
        if (rendered === null) return null;
        return (
          // Blocks have no id, and a saved lesson's blocks never move.
          <div key={index} data-block tabIndex={-1}>
            {rendered}
          </div>
        );
      })}
    </article>
  );
}
