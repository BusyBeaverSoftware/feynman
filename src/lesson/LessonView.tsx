// The reader column: a lesson's blocks, in order.
import { useEffect, useRef, type ComponentProps, type ReactNode } from "react";
import type { Media } from "../ipc/types";
import { useShortcut } from "../keyboard/useShortcut";
import { AssessmentBlock, type RenderActivity } from "./AssessmentBlock";
import { AnimationBlock } from "./AnimationBlock";
import { CalloutBlock } from "./CalloutBlock";
import { ChartBlock } from "./ChartBlock";
import { IllustrationBlock } from "./IllustrationBlock";
import { DiagramBlock } from "./DiagramBlock";
import { ImageBlock } from "./ImageBlock";
import type { Block, Lesson } from "./schema";
import { TextBlock } from "./TextBlock";
import { VideoBlock } from "./VideoBlock";
import { WorkedExampleBlock } from "./WorkedExampleBlock";

interface LessonViewProps {
  lesson: Lesson;
  renderActivity: RenderActivity;
  assessmentItem: ComponentProps<typeof AssessmentBlock>["assessmentItem"];
  /** The media rows by block index; empty where a screen has none. */
  media: ReadonlyMap<number, Media>;
  onRetryMedia: (media: Media) => void;
  /** The block being narrated: marked, and kept in view without taking focus. */
  activeBlockIndex?: number;
  /** Called when the learner submits an assessment, with the block and its score. */
  onAssessmentSubmitted?: (block: Extract<Block, { kind: "assessment" }>, score: number) => void;
}

function renderBlock(
  block: Block,
  index: number,
  {
    renderActivity,
    assessmentItem,
    media,
    onRetryMedia,
    onAssessmentSubmitted,
  }: Omit<LessonViewProps, "lesson" | "activeBlockIndex">,
): ReactNode {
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
      return (
        <AssessmentBlock
          block={block}
          assessmentItem={assessmentItem}
          renderActivity={renderActivity}
          onSubmitted={(score) => onAssessmentSubmitted?.(block, score)}
        />
      );
    case "diagram":
      return <DiagramBlock mermaid={block.mermaid} caption={block.caption} />;
    case "chart":
      return <ChartBlock chart={block.chart} caption={block.caption} />;
    case "illustration":
      return <IllustrationBlock svg={block.svg} alt={block.alt} caption={block.caption} />;
    case "animation":
      return <AnimationBlock steps={block.steps} alt={block.alt} caption={block.caption} />;
    case "image":
      return <ImageBlock block={block} media={media.get(index)} onRetry={onRetryMedia} />;
    case "video":
      return <VideoBlock block={block} media={media.get(index)} onRetry={onRetryMedia} />;
  }
}

export function LessonView({ lesson, activeBlockIndex, ...activities }: LessonViewProps) {
  const article = useRef<HTMLElement>(null);

  // The reading moves the view, never the focus.
  useEffect(() => {
    if (activeBlockIndex === undefined) return;
    const block = article.current?.querySelector<HTMLElement>('[aria-current="true"]');
    // jsdom has no scrollIntoView.
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    block?.scrollIntoView?.({ block: "nearest" });
  }, [activeBlockIndex]);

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
    // .lesson keeps the reading measure (spec: Style & Feel » Feel and comparables).
    <article ref={article} className="lesson">
      <h1>{lesson.title}</h1>
      {lesson.blocks.map((block, index) => {
        const rendered = renderBlock(block, index, activities);
        // A block that shows nothing must not be a stop for J and K.
        if (rendered === null) return null;
        return (
          // Blocks have no id, and a saved lesson's blocks never move.
          <div
            key={index}
            data-block
            tabIndex={-1}
            aria-current={index === activeBlockIndex ? "true" : undefined}
            style={index === activeBlockIndex ? { borderLeft: "4px solid currentColor" } : undefined}
          >
            {rendered}
          </div>
        );
      })}
    </article>
  );
}
