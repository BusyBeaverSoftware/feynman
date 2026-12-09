// The answer area of a short-answer activity; ActivityCard draws everything else, including Ctrl+Enter.
import { OutcomeMark } from "../core/OutcomeBadge";
import type { ActivityViewProps } from "../core/types";
import type { ShortAnswerContent, ShortAnswerResponse } from "./schema";

export function ShortAnswerView(props: ActivityViewProps<ShortAnswerContent, ShortAnswerResponse>) {
  const { content, response, mode, busy, result } = props;
  const unit = "unit" in content.match ? content.match.unit : undefined;

  return (
    <>
      <label style={{ display: "flex", gap: "0.5em" }}>
        Your answer
        <input
          type="text"
          maxLength={content.maxLength}
          value={response.text}
          disabled={busy || mode !== "answering"}
          onChange={(event) => {
            props.onChange({ text: event.target.value });
          }}
        />
        {unit && <span>{unit}</span>}
      </label>
      {/* rawScore, not score: a hint penalty does not make an accepted answer wrong. */}
      {mode === "graded" && result && (
        <p>
          <OutcomeMark outcome={result.rawScore === 1 ? "correct" : "incorrect"} />
        </p>
      )}
    </>
  );
}
