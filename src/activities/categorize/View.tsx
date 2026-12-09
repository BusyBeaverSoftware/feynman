// The answer area of a categorize activity: an unsorted pool and one region per category.
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { OutcomeMark } from "../core/OutcomeBadge";
import type { ActivityViewProps } from "../core/types";
import type { CategorizeContent, CategorizeResponse } from "./schema";

type Item = CategorizeContent["items"][number];

export function CategorizeView(props: ActivityViewProps<CategorizeContent, CategorizeResponse>) {
  const { content, response, mode, busy } = props;
  const [selected, setSelected] = useState<string>(); // the item a "Put here" button would move
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const moved = useRef<string>();
  const id = useId();
  const disabled = busy || mode !== "answering";
  const placement = new Map(Object.entries(response.placement)); // own keys only, whatever an item is called

  // A moved item is a new button in another region, so it has to be given the focus again.
  useEffect(() => {
    if (moved.current === undefined) return;
    buttons.current.get(moved.current)?.focus();
    moved.current = undefined;
  }, [response.placement]);

  function place(itemKey: string, categoryKey: string | null) {
    moved.current = itemKey;
    setSelected(undefined);
    props.onChange({ placement: { ...response.placement, [itemKey]: categoryKey } });
  }

  function handleKeyDown(event: KeyboardEvent, itemKey: string) {
    // Modified keys are left to bubble: the card submits on Ctrl+Enter.
    if (disabled || event.ctrlKey || event.altKey || event.metaKey) return;

    const category = content.categories[Number(event.key) - 1];
    if (event.key === "0") place(itemKey, null);
    else if (category) place(itemKey, category.key);
  }

  function verdict(item: Item): ReactNode {
    if (placement.get(item.key) === item.categoryKey) return <OutcomeMark outcome="correct" />;
    const label = content.categories.find((category) => category.key === item.categoryKey)?.label;
    return <OutcomeMark outcome="incorrect"> (belongs in {String(label)})</OutcomeMark>;
  }

  /** `position` is 0 for the pool: ids are built from it, as a key may hold spaces. */
  function region(position: number, categoryKey: string | null, heading: string) {
    const headingId = `${id}-${String(position)}`;
    return (
      <section key={position} aria-labelledby={headingId}>
        <h3 id={headingId}>{heading}</h3>
        <ul>
          {content.items
            .filter((item) => (placement.get(item.key) ?? null) === categoryKey)
            .map((item) => (
              <li key={item.key}>
                <button
                  ref={(node) => {
                    if (node) buttons.current.set(item.key, node);
                    else buttons.current.delete(item.key);
                  }}
                  type="button"
                  style={{ whiteSpace: "pre-wrap" }}
                  aria-pressed={selected === item.key}
                  disabled={disabled}
                  onClick={() => {
                    setSelected(selected === item.key ? undefined : item.key);
                  }}
                  onKeyDown={(event) => {
                    handleKeyDown(event, item.key);
                  }}
                >
                  {item.text}
                </button>
                {mode === "graded" && <span> {verdict(item)}</span>}
              </li>
            ))}
        </ul>
        <button
          type="button"
          disabled={disabled || selected === undefined}
          onClick={() => {
            if (selected !== undefined) place(selected, categoryKey);
          }}
        >
          Put here
        </button>
      </section>
    );
  }

  return (
    <div>
      {region(0, null, "Unsorted")}
      {content.categories.map((category, index) =>
        region(index + 1, category.key, `${String(index + 1)}. ${category.label}`),
      )}
    </div>
  );
}
