// The answer area of a free response; ActivityCard draws everything else, including Ctrl+Enter.
import { countWords } from "../../depth/levels";
import { Markdown } from "../../lesson/Markdown";
import type { ActivityViewProps, SelfGradeViewProps } from "../core/types";
import { RubricChecklist } from "./RubricChecklist";
import type { FreeResponseContent, FreeResponseResponse } from "./schema";

export function FreeResponseView(props: ActivityViewProps<FreeResponseContent, FreeResponseResponse>) {
  const { content, response, mode, busy } = props;
  const words = countWords(response.text);
  const [min = 0, max = 0] = content.wordRange;
  const marking = response.selfMarks !== undefined;
  const answering = mode === "answering";

  return (
    <div>
      <label style={{ display: "flex", flexDirection: "column", gap: "0.5em" }}>
        Your answer
        <textarea
          rows={8}
          value={response.text}
          disabled={busy || !answering || marking}
          onChange={(event) => {
            props.onChange({ ...response, text: event.target.value });
          }}
        />
      </label>
      <p aria-live="polite">
        {words} {words === 1 ? "word" : "words"} (aim for {min}–{max})
      </p>
      {words > 0 && (words < min || words > max) && (
        <p role="status">⚠ Outside the suggested length. You can still submit.</p>
      )}
      {content.grading === "self" && !marking && answering && (
        <button
          type="button"
          disabled={busy || response.text.trim() === ""}
          onClick={() => {
            props.onChange({ ...response, selfMarks: {} });
          }}
        >
          Mark against the model answer
        </button>
      )}
      {content.grading === "self" && marking && (
        <>
          {answering && (
            <>
              <h4>Model answer</h4>
              <Markdown text={content.modelAnswer} />
            </>
          )}
          <RubricChecklist
            rubric={content.rubric}
            marks={response.selfMarks ?? {}}
            disabled={busy || !answering}
            onMark={(key, level) => {
              props.onChange({ ...response, selfMarks: { ...response.selfMarks, [key]: level } });
            }}
          />
        </>
      )}
    </div>
  );
}

/** The checklist ActivityCard shows after Disagree: the learner's own marks for each criterion. */
export function FreeResponseSelfGradeView({
  content,
  response,
  onChange,
}: SelfGradeViewProps<FreeResponseContent, FreeResponseResponse>) {
  return (
    <RubricChecklist
      rubric={content.rubric}
      marks={response.selfMarks ?? {}}
      disabled={false}
      onMark={(key, level) => {
        onChange({ ...response, selfMarks: { ...response.selfMarks, [key]: level } });
      }}
    />
  );
}
