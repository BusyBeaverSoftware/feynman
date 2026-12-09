// The reader column: a lesson's blocks, in order.
import { Fragment, type ReactNode } from "react";
import type { ActivityContentBase } from "../activities/core/types";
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
  return (
    // The measure of the reading column (spec: Style & Feel » Feel and comparables).
    <article style={{ maxWidth: "72ch" }}>
      <h1>{lesson.title}</h1>
      {lesson.blocks.map((block, index) => (
        // Blocks have no id, and a saved lesson's blocks never move.
        <Fragment key={index}>{renderBlock(block, renderActivity)}</Fragment>
      ))}
    </article>
  );
}
