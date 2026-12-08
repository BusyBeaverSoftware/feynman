// The answer area of a flashcard deck: one card at a time, flipped and then rated by the learner.
import { useRef, useState, type KeyboardEvent } from "react";
import type { ActivityViewProps } from "../core/types";
import { PlainText } from "../core/UnknownActivity";
import { ratingSchema, type FlashcardsContent, type FlashcardsResponse, type Rating } from "./schema";

const RATING_LABELS: Record<Rating, string> = { again: "Again", hard: "Hard", good: "Good", easy: "Easy" };
const ARROW_STEPS: Partial<Record<string, 1 | -1>> = { ArrowRight: 1, ArrowLeft: -1 };

export function FlashcardsView(props: ActivityViewProps<FlashcardsContent, FlashcardsResponse>) {
  const { content, response, mode, busy } = props;
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const flipButton = useRef<HTMLButtonElement>(null);
  const disabled = busy || mode !== "answering";
  const ratings = new Map(Object.entries(response.ratings)); // own keys only, whatever a card is called
  const card = content.cards[index];
  const last = content.cards.length - 1;

  if (!card) return null;

  /** Shows another card, front up. */
  function show(next: number) {
    setIndex(next);
    setFlipped(false);
  }

  function move(step: 1 | -1) {
    const next = Math.min(last, Math.max(0, index + step));
    if (next === index) return;
    // Previous or Next is disabled at an end, and a disabled button loses the focus the shortcuts need.
    if (next === 0 || next === last) flipButton.current?.focus();
    show(next);
  }

  /** Rates the current card, then moves to the next unrated one, wrapping around; stays if there is none. */
  function rate(key: string, rating: Rating) {
    props.onChange({ ratings: { ...response.ratings, [key]: rating } });
    const following = [...content.cards.keys()].map((offset) => (index + 1 + offset) % content.cards.length);
    const next = following.find((i) => i !== index && !ratings.has(content.cards[i]?.key ?? ""));
    flipButton.current?.focus(); // the rating buttons are about to be disabled
    show(next ?? index);
  }

  function handleKeyDown(event: KeyboardEvent, key: string) {
    // Modified keys are left to bubble: the card submits on Ctrl+Enter.
    if (disabled || event.ctrlKey || event.altKey || event.metaKey) return;

    const step = ARROW_STEPS[event.key];
    const rating = ratingSchema.options[Number(event.key) - 1];
    if (event.key === " ") {
      event.preventDefault(); // or a focused button would also be clicked
      setFlipped(!flipped);
    } else if (step !== undefined) {
      event.preventDefault();
      move(step);
    } else if (rating && flipped) {
      rate(key, rating);
    }
  }

  return (
    // The div only catches the shortcuts bubbling up from the buttons inside it.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div
      onKeyDown={(event) => {
        handleKeyDown(event, card.key);
      }}
    >
      <p>
        Card {index + 1} of {content.cards.length}
      </p>
      <PlainText text={card.front} />
      {flipped && (
        <>
          <hr />
          <PlainText text={card.back} />
          {card.mnemonic && <PlainText text={`Mnemonic: ${card.mnemonic}`} />}
        </>
      )}
      <button
        ref={flipButton}
        type="button"
        disabled={disabled}
        onClick={() => {
          setFlipped(!flipped);
        }}
      >
        Flip (Space)
      </button>
      {ratingSchema.options.map((rating, i) => (
        <button
          key={rating}
          type="button"
          disabled={disabled || !flipped}
          onClick={() => {
            rate(card.key, rating);
          }}
        >
          {RATING_LABELS[rating]} ({i + 1})
        </button>
      ))}
      <button
        type="button"
        disabled={disabled || index === 0}
        onClick={() => {
          move(-1);
        }}
      >
        Previous
      </button>
      <button
        type="button"
        disabled={disabled || index === last}
        onClick={() => {
          move(1);
        }}
      >
        Next
      </button>
      <ol aria-label="Progress">
        {content.cards.map((other, i) => (
          <li key={other.key} aria-current={i === index ? "step" : undefined}>
            Card {i + 1}: {ratings.get(other.key) ?? "not rated"}
          </li>
        ))}
      </ol>
    </div>
  );
}
