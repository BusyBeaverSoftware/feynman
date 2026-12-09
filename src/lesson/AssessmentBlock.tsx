// An assessment: its activities, then Submit assessment and the score against passThreshold (spec: Scope & Budget »
// Assessments, mastery and adaptive suggestions). It has no time limit, and a retake re-uses the same items (DEC-35).
import { Fragment, useState, type ReactNode } from "react";
import type { ActivityContentBase, GradeResult, Outcome } from "../activities/core/types";
import { assessmentScore, passed } from "../progress/assessment";
import type { Block } from "./schema";

/** What the block needs to know of an item that can be answered. */
export interface AssessmentItem {
  activityId: string;
  points: number;
  /** The latest stored attempt, if the item has one. */
  lastAttempt?: { score: number | null; outcome: Outcome };
}

/** How an activity is rendered as part of a take of an assessment. */
export interface ActivityTake {
  take: number; // 0 until the first Retake; only take 0 restores stored attempts
  attemptsThisSession: number; // of this activity, in any take
  onAttempt(result: GradeResult): void;
}

export type RenderActivity = (activity: ActivityContentBase<string>, take?: ActivityTake) => ReactNode;

interface AssessmentBlockProps {
  block: Extract<Block, { kind: "assessment" }>;
  /** Undefined for an item that cannot be shown: it is left out of the score. */
  assessmentItem: (activity: ActivityContentBase<string>) => AssessmentItem | undefined;
  renderActivity: RenderActivity;
  onSubmitted?: (score: number) => void;
}

interface ItemGrade {
  score: number;
  outcome: Outcome;
}

const isAnswered = (grade: ItemGrade | undefined) => grade !== undefined && grade.outcome !== "pending";
const toGrade = ({ score, outcome }: { score: number | null; outcome: Outcome }) => ({ score: score ?? 0, outcome });

export function AssessmentBlock({ block, assessmentItem, renderActivity, onSubmitted }: AssessmentBlockProps) {
  const entries = block.activities.map((activity) => ({ activity, item: assessmentItem(activity) }));
  const items = entries.flatMap(({ item }) => item ?? []);
  // Seeded once, on mount: what happens afterwards is this block's own state.
  const [state, setState] = useState(() => {
    const latest = new Map<string, ItemGrade>(
      items.flatMap(({ activityId, lastAttempt }) =>
        lastAttempt ? [[activityId, toGrade(lastAttempt)] as const] : [],
      ),
    );
    return {
      take: 0,
      latest, // by activity id, in the current take
      made: new Map<string, number>(), // attempts this session, by activity id
      submitted: items.length > 0 && items.every(({ activityId }) => isAnswered(latest.get(activityId))),
    };
  });

  const complete = items.length > 0 && items.every(({ activityId }) => isAnswered(state.latest.get(activityId)));
  const score = assessmentScore(
    items.map(({ activityId, points }) => ({ points, score: state.latest.get(activityId)?.score ?? 0 })),
  );

  function record(take: number, activityId: string, result: GradeResult) {
    setState((previous) => ({
      ...previous,
      made: new Map(previous.made).set(activityId, (previous.made.get(activityId) ?? 0) + 1),
      // A grade that arrives after a Retake belongs to the take that was left.
      latest: take === previous.take ? new Map(previous.latest).set(activityId, toGrade(result)) : previous.latest,
    }));
  }

  function submit() {
    setState((previous) => ({ ...previous, submitted: true }));
    onSubmitted?.(score);
  }

  function retake() {
    setState((previous) => ({ ...previous, take: previous.take + 1, latest: new Map(), submitted: false }));
  }

  return (
    <section>
      <h2>{block.title}</h2>
      {entries.map(({ activity, item }) => {
        const activityId = item?.activityId;
        return (
          // A new key in each take, so that every card starts again in answering mode.
          <Fragment key={`${activity.key}-${String(state.take)}`}>
            {renderActivity(
              activity,
              activityId === undefined
                ? undefined
                : {
                    take: state.take,
                    attemptsThisSession: state.made.get(activityId) ?? 0,
                    onAttempt: (result) => {
                      record(state.take, activityId, result);
                    },
                  },
            )}
          </Fragment>
        );
      })}
      {state.submitted ? (
        <>
          <p role="status">
            Score: {Math.round(score * 100)}% –{" "}
            <strong>{passed(score, block.passThreshold) ? "Passed" : "Not passed"}</strong>
          </p>
          <button type="button" onClick={retake}>
            Retake
          </button>
        </>
      ) : (
        <button type="button" disabled={!complete} onClick={submit}>
          Submit assessment
        </button>
      )}
    </section>
  );
}
