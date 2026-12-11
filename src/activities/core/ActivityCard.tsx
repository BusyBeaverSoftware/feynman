// The shell every activity renders in (spec: Scope & Budget » Activity framework: shared base contract).
// It draws everything common; a plugin's View draws only the answer area.
import { useId, useState, type KeyboardEvent } from "react";
import { isTypingTarget, matches, shortcutFor } from "../../keyboard/shortcuts";
import { Markdown } from "../../lesson/Markdown";
import { getPlugin, type AnyActivityPlugin } from "../registry";
import { applyHintPenalty, outcomeFor } from "./scoring";
import { OutcomeBadge, outcomeWord } from "./OutcomeBadge";
import type { ActivityContentBase, AttemptEnvelope, GradeContext, GradeResult } from "./types";
import { UnknownActivity } from "./UnknownActivity";

interface ActivityCardProps {
  activityId: string;
  content: ActivityContentBase<string>; // as stored; validated by the plugin's contentSchema
  priorAttemptCount: number; // 0 for a fresh activity
  /** The `rawScore` of each saved attempt, oldest first. */
  priorRawScores?: number[];
  /** The latest saved attempt: the card opens graded with it, unless its response no longer parses. */
  lastAttempt?: { response: unknown; result: GradeResult; hintsUsed: number };
  gradeContext: GradeContext;
  askConfidence: boolean;
  onAttempt(envelope: AttemptEnvelope<unknown>, result: GradeResult): void | Promise<void>;
  /** A saved, ungraded response; it opens the card in answering mode when the plugin's schema accepts it. */
  draft?: unknown;
  /** Saves the current response as the activity's draft; shown only for plugins with `savesDrafts`. */
  onSaveDraft?(response: unknown): Promise<void>;
  /** Lets a plugin's View attach a file to this activity; passed through as `pickFile`. */
  pickFile?: () => Promise<{ mediaId: string; name: string } | null>;
  /** The learner replaced the grade of an attempt with their own. */
  onOverride?(attemptNumber: number, result: GradeResult): void | Promise<void>;
  resolvePlugin?: (type: string) => AnyActivityPlugin | undefined;
}

type Confidence = NonNullable<AttemptEnvelope<unknown>["confidence"]>;
const CONFIDENCE_LEVELS: readonly Confidence[] = [1, 2, 3, 4, 5];

// What the learner can give themselves after Disagree, in the badge's words.
const SELF_GRADES = [
  { rawScore: 1, word: outcomeWord("correct") },
  { rawScore: 0.5, word: outcomeWord("partial") },
  { rawScore: 0, word: outcomeWord("incorrect") },
];

export function ActivityCard({ resolvePlugin = getPlugin, ...props }: ActivityCardProps) {
  const plugin = resolvePlugin(props.content.type);
  const parsed = plugin?.contentSchema.safeParse(props.content);
  if (!plugin || !parsed?.success) {
    return <UnknownActivity prompt={props.content.prompt} explanation={props.content.explanation} />;
  }
  // Keyed so that a different activity in the same position starts with fresh state.
  return <PluginCard key={props.activityId} {...props} plugin={plugin} content={parsed.data} />;
}

type PluginCardProps = Omit<ActivityCardProps, "resolvePlugin"> & { plugin: AnyActivityPlugin };

function PluginCard(props: PluginCardProps) {
  const { plugin, content, askConfidence } = props;
  // Read once, on mount: what happens afterwards is this card's own state.
  const [restored] = useState(() => {
    if (!props.lastAttempt) return undefined;
    const parsed = plugin.responseSchema.safeParse(props.lastAttempt.response);
    return parsed.success ? { ...props.lastAttempt, response: parsed.data } : undefined;
  });
  // A draft that parses wins over a graded attempt: the learner was working on the next one.
  const [restoredDraft] = useState(() => {
    if (props.draft === undefined || props.draft === null) return undefined;
    const parsed = plugin.responseSchema.safeParse(props.draft);
    return parsed.success ? { response: parsed.data } : undefined;
  });
  const [response, setResponse] = useState<unknown>(() =>
    restoredDraft ? restoredDraft.response : restored ? restored.response : plugin.initialResponse(content),
  );
  const [hintsRevealed, setHintsRevealed] = useState(0);
  const [confidence, setConfidence] = useState<Confidence>();
  const [startedAt, setStartedAt] = useState(() => new Date().toISOString());
  // A restored card shows the last of the prior attempts; otherwise this is the next one.
  const [attemptNumber, setAttemptNumber] = useState(props.priorAttemptCount + (restored && !restoredDraft ? 0 : 1));
  const [busy, setBusy] = useState(false);
  const [gradedRawScores, setGradedRawScores] = useState(() => props.priorRawScores ?? []);
  const [result, setResult] = useState<GradeResult | undefined>(restoredDraft ? undefined : restored?.result);
  // Hints can still be revealed after grading; a self-grade is penalised only for those used before it.
  const [gradedHints, setGradedHints] = useState(restoredDraft ? 0 : (restored?.hintsUsed ?? 0));
  const [draftStatus, setDraftStatus] = useState<{ saved: true } | { saved: false; message: string }>();
  const [disputing, setDisputing] = useState(false);
  const [selfGrade, setSelfGrade] = useState<number>();
  // The marks of a plugin's own self-grading area; seeded when Disagree opens.
  const [disputeResponse, setDisputeResponse] = useState<unknown>();
  const [failure, setFailure] = useState<string>();
  const confidenceName = useId();
  const selfGradeName = useId();

  const hintsLeft = content.hints.length - hintsRevealed;
  const canCheck = !busy && !result && plugin.canSubmit(content, response);
  const pluginSelfGrade = plugin.selfGrade;
  const pluginScore = disputing ? pluginSelfGrade?.score(content, disputeResponse) : undefined;
  const canDispute = (result?.grader === "ai" || result?.canDispute === true) && !result.overriddenByLearner;

  async function check() {
    setBusy(true);
    setFailure(undefined);
    setDraftStatus(undefined); // saving the attempt deletes the draft
    let graded: GradeResult;
    try {
      graded = await plugin.grade(content, response, hintsRevealed, props.gradeContext);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
      return;
    } finally {
      setBusy(false);
    }
    setResult(graded);
    setGradedRawScores((previous) => [...previous, graded.rawScore]);
    setGradedHints(hintsRevealed);
    await props.onAttempt(
      {
        activityId: props.activityId,
        attemptNumber,
        response,
        hintsUsed: hintsRevealed,
        ...(askConfidence && confidence !== undefined ? { confidence } : {}),
        startedAt,
        submittedAt: new Date().toISOString(),
      },
      graded,
    );
  }

  async function saveDraft() {
    if (!props.onSaveDraft) return;
    setDraftStatus(undefined);
    try {
      await props.onSaveDraft(response);
      setDraftStatus({ saved: true });
    } catch (error) {
      setDraftStatus({ saved: false, message: error instanceof Error ? error.message : String(error) });
    }
  }

  async function applySelfGrade(
    graded: GradeResult,
    { rawScore, items, feedback }: Pick<GradeResult, "rawScore" | "items" | "feedback">,
  ) {
    const score = applyHintPenalty(rawScore, gradedHints);
    // Built field by field so that graderModel and canDispute do not carry over.
    const overridden: GradeResult = {
      rawScore,
      score,
      outcome: outcomeFor(rawScore, score),
      items,
      feedback,
      grader: "self",
      overriddenByLearner: true,
      reviewSeeds: graded.reviewSeeds,
    };
    setResult(overridden);
    // Only the latest attempt can be overridden. A reload reads this rawScore from the saved result.
    setGradedRawScores((previous) => [...previous.slice(0, -1), rawScore]);
    await props.onOverride?.(attemptNumber, overridden);
  }

  function tryAgain() {
    setResponse(plugin.retryResponse?.(content, response) ?? plugin.initialResponse(content));
    setConfidence(undefined);
    setResult(undefined);
    setDraftStatus(undefined);
    setDisputing(false);
    setSelfGrade(undefined);
    setDisputeResponse(undefined);
    setAttemptNumber((previous) => previous + 1);
    setStartedAt(new Date().toISOString());
  }

  function revealHint() {
    setHintsRevealed(hintsRevealed + 1);
  }

  function handleKeyDown(event: KeyboardEvent) {
    if (event.ctrlKey && !event.shiftKey && event.key === "Enter" && canCheck) {
      event.preventDefault(); // or a focused button would also be clicked
      void check();
    }
    // Reaching this handler means focus is inside this card.
    if (matches(event.nativeEvent, shortcutFor("hint")) && !isTypingTarget(event.target) && hintsLeft > 0 && !busy) {
      event.preventDefault();
      revealHint();
    }
  }

  return (
    // The section only catches the shortcuts bubbling up from the controls inside it.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <section className="activity-card" onKeyDown={handleKeyDown}>
      <Markdown text={content.prompt} />
      {hintsRevealed > 0 && (
        <ol aria-label="Hints">
          {content.hints.slice(0, hintsRevealed).map((hint, index) => (
            <li key={index}>
              <Markdown text={hint} />
            </li>
          ))}
        </ol>
      )}
      {hintsLeft > 0 && (
        <button type="button" disabled={busy} onClick={revealHint}>
          Hint ({hintsLeft} left)
        </button>
      )}
      <plugin.View
        content={content}
        response={response}
        mode={result ? "graded" : "answering"}
        busy={busy}
        result={result}
        pickFile={props.pickFile}
        labs={props.gradeContext.labs}
        history={{ gradedRawScores }}
        onChange={(next) => {
          setResponse(next);
          setDraftStatus(undefined); // the saved draft no longer matches what is shown
        }}
      />
      {askConfidence && (
        <fieldset disabled={busy || result !== undefined}>
          <legend>How sure are you?</legend>
          {CONFIDENCE_LEVELS.map((level) => (
            <label key={level}>
              <input
                type="radio"
                name={confidenceName}
                value={level}
                checked={confidence === level}
                onChange={() => {
                  setConfidence(level);
                }}
              />
              {level}
            </label>
          ))}
        </fieldset>
      )}
      <button type="button" disabled={!canCheck} onClick={() => void check()}>
        Check
      </button>
      {plugin.savesDrafts === true && props.onSaveDraft && !result && !busy && (
        <>
          <button type="button" onClick={() => void saveDraft()}>
            Save draft
          </button>
          {draftStatus?.saved === true && <p role="status">Draft saved</p>}
          {draftStatus?.saved === false && <p role="alert">Draft not saved: {draftStatus.message}</p>}
        </>
      )}
      {failure !== undefined && <p role="alert">Grading failed: {failure}</p>}
      {result && (
        <>
          <OutcomeBadge outcome={result.outcome} />
          <Markdown text={result.feedback} />
          {canDispute && (
            <>
              {/* It stays in place when opened, so keyboard focus is not lost. */}
              <button
                type="button"
                aria-expanded={disputing}
                onClick={() => {
                  if (!disputing && pluginSelfGrade) {
                    setDisputeResponse(pluginSelfGrade.start(content, response, result));
                  }
                  setDisputing(true);
                }}
              >
                {result.outcome === "pending" ? "Mark it myself" : "Disagree"}
              </button>
              {disputing && pluginSelfGrade && (
                <>
                  <pluginSelfGrade.View
                    content={content}
                    response={disputeResponse}
                    result={result}
                    onChange={setDisputeResponse}
                  />
                  <button
                    type="button"
                    disabled={pluginScore === undefined}
                    onClick={() => {
                      if (pluginScore) void applySelfGrade(result, pluginScore);
                    }}
                  >
                    Use my grade
                  </button>
                </>
              )}
              {disputing && !pluginSelfGrade && (
                <>
                  <fieldset>
                    <legend>Your grade</legend>
                    {SELF_GRADES.map(({ rawScore, word }) => (
                      <label key={rawScore}>
                        <input
                          type="radio"
                          name={selfGradeName}
                          checked={selfGrade === rawScore}
                          onChange={() => {
                            setSelfGrade(rawScore);
                          }}
                        />
                        {word}
                      </label>
                    ))}
                  </fieldset>
                  <button
                    type="button"
                    disabled={selfGrade === undefined}
                    onClick={() => {
                      if (selfGrade !== undefined) {
                        void applySelfGrade(result, {
                          rawScore: selfGrade,
                          items: result.items,
                          feedback: result.feedback,
                        });
                      }
                    }}
                  >
                    Use my grade
                  </button>
                </>
              )}
            </>
          )}
          <Markdown text={content.explanation} />
          <button type="button" onClick={tryAgain}>
            Try again
          </button>
        </>
      )}
    </section>
  );
}
