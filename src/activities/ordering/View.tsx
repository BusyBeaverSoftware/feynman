// The answer area of an ordering activity; ActivityCard draws everything else, including Ctrl+Enter.
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { ActivityViewProps } from "../core/types";
import type { OrderingContent, OrderingResponse } from "./schema";

const ARROW_STEPS: Partial<Record<string, 1 | -1>> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };

function ItemText({ text, monospace }: { text: string; monospace: boolean }) {
  // `pre` keeps a code line's indentation.
  if (monospace) return <code style={{ whiteSpace: "pre" }}>{text}</code>;
  return <span style={{ whiteSpace: "pre-wrap" }}>{text}</span>;
}

export function OrderingView(props: ActivityViewProps<OrderingContent, OrderingResponse>) {
  const { content, response, mode, busy } = props;
  const disabled = busy || mode !== "answering";
  const [liftedKey, setLiftedKey] = useState<string>();
  const [announcement, setAnnouncement] = useState("");
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const movedKey = useRef<string>();

  // Grading drops the item, so that nothing is still lifted after "Try again".
  if (disabled && (liftedKey !== undefined || announcement !== "")) {
    setLiftedKey(undefined);
    setAnnouncement("");
  }

  // Reordering moves DOM nodes, which can lose focus; give it back to the item that moved.
  useEffect(() => {
    if (movedKey.current === undefined) return;
    buttons.current.get(movedKey.current)?.focus();
    movedKey.current = undefined;
  });

  const itemsByKey = new Map(content.items.map((item) => [item.key, item]));
  const shown = response.order.flatMap((key) => itemsByKey.get(key) ?? []);

  function toggle(key: string) {
    setLiftedKey(liftedKey === key ? undefined : key);
  }

  /** Swaps the item with its neighbour; at either end of the list there is none. */
  function move(from: number, step: 1 | -1) {
    const to = from + step;
    const item = shown[from];
    const neighbour = shown[to];
    if (!item || !neighbour) return;

    const order = shown.map((other) => other.key);
    order[from] = neighbour.key;
    order[to] = item.key;
    movedKey.current = item.key;
    setAnnouncement(`Moved ${item.text.trim()} to position ${String(to + 1)} of ${String(order.length)}`);
    props.onChange({ order });
  }

  function handleKeyDown(event: KeyboardEvent, key: string, index: number) {
    // Modified keys are left to bubble: the card submits on Ctrl+Enter.
    if (disabled || event.ctrlKey || event.altKey || event.metaKey) return;

    const step = ARROW_STEPS[event.key];
    if (step !== undefined) {
      event.preventDefault(); // or the page would scroll
      if (liftedKey === key) {
        move(index, step);
      } else {
        const next = shown[(index + step + shown.length) % shown.length];
        if (next) buttons.current.get(next.key)?.focus();
      }
    } else if (event.key === " ") {
      event.preventDefault(); // or the button would also be clicked, toggling twice
      toggle(key);
    } else if (event.key === "Escape") {
      setLiftedKey(undefined);
    }
  }

  return (
    <>
      <p>Space lifts or drops an item; the arrow keys move a lifted item.</p>
      <ol>
        {shown.map((item, index) => {
          const lifted = liftedKey === item.key;
          return (
            <li key={item.key}>
              <button
                type="button"
                ref={(button) => {
                  if (button) buttons.current.set(item.key, button);
                  else buttons.current.delete(item.key);
                }}
                aria-pressed={lifted}
                disabled={disabled}
                style={{ textAlign: "left" }}
                onClick={() => {
                  toggle(item.key);
                }}
                onKeyDown={(event) => {
                  handleKeyDown(event, item.key, index);
                }}
              >
                {/* A mark as well as aria-pressed, so sighted users can see what is lifted. */}
                {lifted && <span aria-hidden="true">↕ </span>}
                <ItemText text={item.text} monospace={content.monospace} />
              </button>
            </li>
          );
        })}
      </ol>
      <p aria-live="polite">{announcement}</p>
      {mode === "graded" && (
        <>
          <p>Correct order</p>
          <ol aria-label="Correct order">
            {content.items.map((item) => (
              <li key={item.key}>
                <ItemText text={item.text} monospace={content.monospace} />
              </li>
            ))}
          </ol>
        </>
      )}
    </>
  );
}
