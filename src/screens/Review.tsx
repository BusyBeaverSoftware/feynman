// The Review screen (spec: Scope & Budget » Spaced review, DEC-37): the due cards one at a time.
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { listReviewSession, recordReview, setCardSuspended } from "../ipc/review";
import type { ReviewSessionCard } from "../ipc/types";
import { isTypingTarget } from "../keyboard/shortcuts";
import { Markdown } from "../lesson/Markdown";
import { rateCard, type RatingKey } from "../review/scheduler";

const RATING_BUTTONS = [
  { key: 1, label: "Again" },
  { key: 2, label: "Hard" },
  { key: 3, label: "Good" },
  { key: 4, label: "Easy" },
] as const satisfies readonly { key: RatingKey; label: string }[];

export function Review() {
  // Fixed when the screen opens: a card rated Again is not shown again in this session (DECISIONS.md, #77).
  const [cards, setCards] = useState<ReviewSessionCard[]>();
  const [loadFailure, setLoadFailure] = useState<string>();
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const shownAt = useRef(performance.now());
  const showButton = useRef<HTMLButtonElement>(null);
  const backBox = useRef<HTMLDivElement>(null);

  useEffect(() => {
    listReviewSession().then(setCards, (reason: unknown) => {
      setLoadFailure(String(reason));
    });
  }, []);

  const card = cards?.[index];

  // Each new card starts its clock, and the keyboard flow carries on at its Show answer button.
  useEffect(() => {
    shownAt.current = performance.now();
    showButton.current?.focus();
  }, [card?.id]);

  function reveal() {
    setRevealed(true);
    // The button is about to go: park focus on the back so Space cannot press a rating.
    requestAnimationFrame(() => backBox.current?.focus());
  }

  function next() {
    setIndex((current) => current + 1);
    setRevealed(false);
    setError(undefined);
  }

  async function rate(rating: RatingKey) {
    if (!card || !revealed || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const state = rateCard(card, rating, new Date());
      await recordReview({
        cardId: card.id,
        rating: state.rating,
        fsrsJson: state.fsrsJson,
        dueAt: state.dueAt,
        elapsedMs: Math.round(performance.now() - shownAt.current),
      });
      next();
    } catch (reason) {
      setError(`The rating could not be saved: ${String(reason)}`);
    } finally {
      setBusy(false);
    }
  }

  async function suspend() {
    if (!card || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await setCardSuspended(card.id, true);
      next();
    } catch (reason) {
      setError(`The card could not be suspended: ${String(reason)}`);
    } finally {
      setBusy(false);
    }
  }

  // The screen's own keys, not rows of the global table, like the keys inside an activity.
  const handlers = useRef({ reveal, rate, suspend, revealed, hasCard: false });
  handlers.current = { reveal, rate, suspend, revealed, hasCard: card !== undefined };
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
      if (isTypingTarget(event.target)) return;
      if (event.target instanceof Element && event.target.closest('[aria-modal="true"]')) return;
      const current = handlers.current;
      if (!current.hasCard) return;
      if (event.key === " ") {
        event.preventDefault(); // or the page scrolls
        if (!current.revealed) current.reveal();
      } else if (event.key >= "1" && event.key <= "4") {
        event.preventDefault();
        void current.rate(Number(event.key) as RatingKey);
      } else if (event.key.toLowerCase() === "s") {
        event.preventDefault();
        void current.suspend();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  if (loadFailure !== undefined) {
    return (
      <main>
        <h1>Review</h1>
        <p role="alert">Could not load the review session: {loadFailure}</p>
      </main>
    );
  }
  if (cards === undefined) {
    return (
      <main>
        <h1>Review</h1>
        <p>Loading…</p>
      </main>
    );
  }
  if (!card) {
    return (
      <main>
        <h1>Review</h1>
        <p>{cards.length === 0 ? "Nothing is due for review." : "Review finished. Well done."}</p>
        <p>
          <Link to="/">Back to Home</Link>
        </p>
      </main>
    );
  }

  return (
    <main>
      <h1>Review</h1>
      <p>
        Card {index + 1} of {cards.length}
        {card.isNew && " (new)"}
      </p>
      <section aria-label="Card front">
        <Markdown text={card.front} />
      </section>
      {revealed ? (
        <>
          <section aria-label="Card back" ref={backBox} tabIndex={-1}>
            <Markdown text={card.back} />
          </section>
          <p>
            {RATING_BUTTONS.map(({ key, label }) => (
              <button
                key={key}
                type="button"
                disabled={busy}
                onClick={() => {
                  void rate(key);
                }}
              >
                {label} ({key})
              </button>
            ))}
          </p>
        </>
      ) : (
        <p>
          <button ref={showButton} type="button" onClick={reveal}>
            Show answer (Space)
          </button>
        </p>
      )}
      <p>
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            void suspend();
          }}
        >
          Suspend (S)
        </button>{" "}
        <Link to={`/course/${card.courseId}/${card.lessonId}`}>Open the lesson</Link>
      </p>
      {error !== undefined && <p role="alert">{error}</p>}
    </main>
  );
}
