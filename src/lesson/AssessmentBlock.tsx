// An assessment as a titled list of its activities. Scoring against passThreshold is #29.
import { Fragment, type ReactNode } from "react";
import type { ActivityContentBase } from "../activities/core/types";
import type { Block } from "./schema";

interface AssessmentBlockProps {
  block: Extract<Block, { kind: "assessment" }>;
  renderActivity: (activity: ActivityContentBase<string>) => ReactNode;
}

export function AssessmentBlock({ block, renderActivity }: AssessmentBlockProps) {
  return (
    <section>
      <h2>{block.title}</h2>
      {block.activities.map((activity) => (
        <Fragment key={activity.key}>{renderActivity(activity)}</Fragment>
      ))}
    </section>
  );
}
