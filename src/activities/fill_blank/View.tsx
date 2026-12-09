// The answer area of a fill-in-the-blank activity: the template with its blanks inline. Tab order is DOM order.
import { Fragment } from "react";
import { OutcomeMark } from "../core/OutcomeBadge";
import type { ActivityViewProps } from "../core/types";
import { TOKEN, type FillBlankContent, type FillBlankResponse } from "./schema";

export function FillBlankView(props: ActivityViewProps<FillBlankContent, FillBlankResponse>) {
  const { content, response, mode, result, busy } = props;
  const disabled = busy || mode !== "answering";
  // Text at the even indices, blank keys at the odd ones.
  const parts = content.template.split(TOKEN);

  function fill(key: string, value: string) {
    props.onChange({ values: { ...response.values, [key]: value } });
  }

  return (
    // The template is plain text until the lesson reader brings the Markdown renderer.
    <p style={{ whiteSpace: "pre-wrap" }}>
      {parts.map((part, index) => {
        if (index % 2 === 0) return part;
        const blank = content.blanks.find((candidate) => candidate.key === part);
        if (!blank) return `{{${part}}}`;

        const label = `Blank ${String((index + 1) / 2)}`;
        const value = response.values[blank.key] ?? "";
        const item = result?.items?.find((candidate) => candidate.itemKey === blank.key);
        return (
          <Fragment key={index}>
            {blank.choices ? (
              <select
                aria-label={label}
                value={value}
                disabled={disabled}
                onChange={(event) => {
                  fill(blank.key, event.target.value);
                }}
              >
                <option value="" />
                {blank.choices.map((choice, position) => (
                  <option key={position} value={choice}>
                    {choice}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                aria-label={label}
                size={Math.max(4, ...blank.accepted.map((answer) => answer.length))}
                value={value}
                disabled={disabled}
                onChange={(event) => {
                  fill(blank.key, event.target.value);
                }}
              />
            )}
            {mode === "graded" && item && (
              <span>
                {" "}
                {item.correct ? (
                  <OutcomeMark outcome="correct" />
                ) : (
                  <OutcomeMark outcome="incorrect"> ({String(blank.accepted[0])})</OutcomeMark>
                )}
              </span>
            )}
          </Fragment>
        );
      })}
    </p>
  );
}
