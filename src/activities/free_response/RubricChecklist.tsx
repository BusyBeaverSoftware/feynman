// One Met / Partly met / Not met choice per rubric criterion; arrow keys move within a criterion, Tab between them.
import { useId, type KeyboardEvent } from "react";
import { InlineMarkdown } from "../../lesson/Markdown";
import type { FreeResponseContent, MarkLevel } from "./schema";

const ARROW_STEPS: Partial<Record<string, 1 | -1>> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };
const LEVELS: { level: MarkLevel; word: string }[] = [
  { level: "met", word: "Met" },
  { level: "partial", word: "Partly met" },
  { level: "not-met", word: "Not met" },
];

interface RubricChecklistProps {
  rubric: FreeResponseContent["rubric"];
  marks: Partial<Record<string, MarkLevel>>;
  disabled: boolean;
  onMark: (key: string, level: MarkLevel) => void;
}

export function RubricChecklist({ rubric, marks, disabled, onMark }: RubricChecklistProps) {
  const name = useId();

  function handleKeyDown(key: string, event: KeyboardEvent<HTMLFieldSetElement>) {
    // Modified keys are left to bubble: the card submits on Ctrl+Enter.
    if (disabled || event.ctrlKey || event.altKey || event.metaKey) return;
    const step = ARROW_STEPS[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const inputs = [...event.currentTarget.querySelectorAll("input")];
    const from = Math.max(0, inputs.indexOf(event.target as HTMLInputElement));
    const next = (from + step + LEVELS.length) % LEVELS.length;
    inputs[next]?.focus();
    const target = LEVELS[next];
    if (target) onMark(key, target.level);
  }

  return (
    <div>
      {rubric.map((criterion) => (
        // The fieldset only catches the arrow keys bubbling up from its radios.
        // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
        <fieldset
          key={criterion.key}
          onKeyDown={(event) => {
            handleKeyDown(criterion.key, event);
          }}
        >
          <legend>
            <InlineMarkdown text={criterion.criterion} />
            {criterion.required ? " (required)" : ""}
          </legend>
          {LEVELS.map(({ level, word }) => (
            <label key={level} style={{ marginRight: "1em" }}>
              <input
                type="radio"
                name={`${name}-${criterion.key}`}
                checked={marks[criterion.key] === level}
                disabled={disabled}
                onChange={() => {
                  onMark(criterion.key, level);
                }}
              />
              {word}
            </label>
          ))}
        </fieldset>
      ))}
    </div>
  );
}
