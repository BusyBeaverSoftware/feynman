// The answer area of a multiple-choice activity; ActivityCard draws everything else.
import { useId, type KeyboardEvent } from "react";
import { InlineMarkdown } from "../../lesson/Markdown";
import { seededShuffle } from "../core/shuffle";
import { OutcomeMark } from "../core/OutcomeBadge";
import type { ActivityViewProps } from "../core/types";
import type { McqContent, McqResponse } from "./schema";

const ARROW_STEPS: Partial<Record<string, 1 | -1>> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };

export function McqView(props: ActivityViewProps<McqContent, McqResponse>) {
  const { content, response, mode, busy } = props;
  const name = useId();
  // Seeded by the activity's key, so every render, attempt and revisit shows the same order.
  const options = content.shuffle ? seededShuffle(content.options, content.key) : content.options;
  const disabled = busy || mode !== "answering";

  /** Selects a radio, or toggles a checkbox. */
  function choose(key: string) {
    if (!content.multipleCorrect) {
      props.onChange({ selected: [key] });
    } else if (response.selected.includes(key)) {
      props.onChange({ selected: response.selected.filter((other) => other !== key) });
    } else {
      props.onChange({ selected: [...response.selected, key] });
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLFieldSetElement>) {
    // Modified keys are left to bubble: the card submits on Ctrl+Enter.
    if (disabled || event.ctrlKey || event.altKey || event.metaKey) return;

    const step = ARROW_STEPS[event.key];
    if (step !== undefined) {
      event.preventDefault(); // arrows only move focus; a radio group would also select
      const inputs = [...event.currentTarget.querySelectorAll("input")];
      const from = inputs.indexOf(event.target as HTMLInputElement);
      inputs[(from + step + inputs.length) % inputs.length]?.focus();
      return;
    }

    const option = options[Number(event.key) - 1];
    if (option) choose(option.key);
  }

  return (
    // The fieldset only catches the keys bubbling up from the inputs inside it.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <fieldset onKeyDown={handleKeyDown}>
      <legend>{content.multipleCorrect ? "Select all that apply" : "Choose one answer"}</legend>
      {options.map((option, index) => {
        const selected = response.selected.includes(option.key);
        return (
          <div key={option.key}>
            <label style={{ display: "flex", gap: "0.5em" }}>
              <input
                type={content.multipleCorrect ? "checkbox" : "radio"}
                name={name}
                checked={selected}
                disabled={disabled}
                onChange={() => {
                  choose(option.key);
                }}
              />
              <span>{index + 1}.</span>
              <InlineMarkdown text={option.text} />
            </label>
            {mode === "graded" && selected && (
              <>
                <p>
                  <OutcomeMark outcome={option.correct ? "correct" : "incorrect"} />
                </p>
                <InlineMarkdown text={option.rationale} />
              </>
            )}
            {mode === "graded" && !selected && option.correct && <p>Correct answer</p>}
          </div>
        );
      })}
    </fieldset>
  );
}
