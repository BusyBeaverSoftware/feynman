// The answer area of a matching activity: pick a left item, then the right item it goes with.
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { OutcomeMark } from "../core/OutcomeBadge";
import type { ActivityViewProps } from "../core/types";
import { InlineMarkdown } from "../../lesson/Markdown";
import type { MatchingContent, MatchingResponse } from "./schema";

const ARROW_STEPS: Partial<Record<string, 1 | -1>> = { ArrowDown: 1, ArrowUp: -1 };
const CLEAR_KEYS: ReadonlySet<string> = new Set(["Delete", "Backspace"]);

interface Line {
  key: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

const COLUMN_STYLE = { display: "flex", flex: 1, flexDirection: "column", gap: "0.5em", padding: 0 } as const;
const BUTTON_STYLE = { display: "flex", gap: "0.5em", width: "100%", textAlign: "left" } as const;

export function MatchingView(props: ActivityViewProps<MatchingContent, MatchingResponse>) {
  const { content, response, mode, result, busy } = props;
  const [picked, setPicked] = useState<string | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const id = useId();
  const container = useRef<HTMLDivElement>(null);
  const leftButtons = useRef<(HTMLButtonElement | null)[]>([]);
  const rightButtons = useRef<(HTMLButtonElement | null)[]>([]);
  const disabled = busy || mode !== "answering";
  const matches = new Map(Object.entries(response.matches)); // own keys only, whatever an item is called

  /** Draws a line from each connected left button to its right button, in the container's coordinates. */
  const measure = useCallback(() => {
    const origin = container.current?.getBoundingClientRect();
    if (!origin) return;
    setLines(
      content.left.flatMap(({ key }, index) => {
        const rightIndex = content.right.findIndex((item) => item.key === response.matches[key]);
        const from = leftButtons.current[index]?.getBoundingClientRect();
        const to = rightButtons.current[rightIndex]?.getBoundingClientRect();
        if (!from || !to) return [];
        return {
          key,
          x1: from.right - origin.left,
          y1: from.top + from.height / 2 - origin.top,
          x2: to.left - origin.left,
          y2: to.top + to.height / 2 - origin.top,
        };
      }),
    );
  }, [content, response.matches]);

  // The picked marker and the graded verdicts can change the buttons' places as much as a new match does.
  useLayoutEffect(measure, [measure, picked, mode, result]);
  useEffect(() => {
    window.addEventListener("resize", measure);
    return () => {
      window.removeEventListener("resize", measure);
    };
  }, [measure]);

  /** Gives the right item to one left item, or to none, taking it from whichever left item held it. */
  function assign(leftKey: string, rightKey: string | null) {
    const next = content.left.map(({ key }) => {
      const current = matches.get(key) ?? null;
      if (key === leftKey) return [key, rightKey] as const;
      return [key, current === rightKey ? null : current] as const;
    });
    props.onChange({ matches: Object.fromEntries(next) });
  }

  function pick(leftKey: string) {
    setPicked(leftKey);
    const matched = content.right.findIndex((item) => item.key === matches.get(leftKey));
    rightButtons.current[Math.max(0, matched)]?.focus();
  }

  function connect(rightKey: string) {
    if (picked === null) return;
    assign(picked, rightKey);
    setPicked(null);
    leftButtons.current[content.left.findIndex((item) => item.key === picked)]?.focus();
  }

  /** Arrows, Delete and Escape. Enter needs no case: a button turns it into a click. */
  function handleKeyDown(
    event: KeyboardEvent,
    column: (HTMLButtonElement | null)[],
    index: number,
    matchedLeft: string | undefined,
  ) {
    // Modified keys are left to bubble: the card submits on Ctrl+Enter.
    if (disabled || event.ctrlKey || event.altKey || event.metaKey) return;

    const step = ARROW_STEPS[event.key];
    if (step !== undefined) {
      event.preventDefault(); // or the page would scroll
      column[(index + step + column.length) % column.length]?.focus();
    } else if (CLEAR_KEYS.has(event.key)) {
      event.preventDefault();
      if (matchedLeft !== undefined) assign(matchedLeft, null);
    } else if (event.key === "Escape") {
      setPicked(null);
    }
  }

  return (
    <div ref={container} style={{ position: "relative", display: "flex", gap: "4em" }}>
      <ul aria-label="Items to match" style={COLUMN_STYLE}>
        {content.left.map((item, index) => {
          const match = content.right.find((other) => other.key === matches.get(item.key));
          const verdict = result?.items?.find((other) => other.itemKey === item.key);
          const answerKey = content.pairs.find(([left]) => left === item.key)?.[1];
          const answer = content.right.find((other) => other.key === answerKey);
          const descriptionId = `${id}-left-${String(index)}`;
          const isPicked = !disabled && picked === item.key;
          return (
            <li key={item.key} style={{ listStyle: "none" }}>
              <button
                ref={(button) => {
                  leftButtons.current[index] = button;
                }}
                type="button"
                style={BUTTON_STYLE}
                disabled={disabled}
                aria-pressed={isPicked}
                aria-describedby={match ? descriptionId : undefined}
                onClick={() => {
                  pick(item.key);
                }}
                onKeyDown={(event) => {
                  handleKeyDown(event, leftButtons.current, index, match ? item.key : undefined);
                }}
              >
                {isPicked && <span aria-hidden="true">▶</span>}
                {match && <strong>{index + 1}</strong>}
                <InlineMarkdown text={item.text} />
              </button>
              {match && (
                <span id={descriptionId} hidden>
                  matched with {match.text}
                </span>
              )}
              {mode === "graded" && verdict && (
                <div>
                  {verdict.correct ? (
                    <OutcomeMark outcome="correct" />
                  ) : (
                    <OutcomeMark outcome="incorrect"> (correct: {answer?.text ?? ""})</OutcomeMark>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <ul aria-label="Matches" style={COLUMN_STYLE}>
        {content.right.map((item, index) => {
          const leftIndex = content.left.findIndex((other) => matches.get(other.key) === item.key);
          const match = content.left[leftIndex];
          const descriptionId = `${id}-right-${String(index)}`;
          return (
            <li key={item.key} style={{ listStyle: "none" }}>
              <button
                ref={(button) => {
                  rightButtons.current[index] = button;
                }}
                type="button"
                style={BUTTON_STYLE}
                disabled={disabled}
                aria-describedby={match ? descriptionId : undefined}
                onClick={() => {
                  connect(item.key);
                }}
                onKeyDown={(event) => {
                  handleKeyDown(event, rightButtons.current, index, match?.key);
                }}
              >
                {match && <strong>{leftIndex + 1}</strong>}
                <InlineMarkdown text={item.text} />
              </button>
              {match && (
                <span id={descriptionId} hidden>
                  matched with {match.text}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <svg
        aria-hidden="true"
        style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }}
      >
        {lines.map(({ key, ...ends }) => (
          <line key={key} {...ends} stroke="currentColor" />
        ))}
      </svg>
    </div>
  );
}
