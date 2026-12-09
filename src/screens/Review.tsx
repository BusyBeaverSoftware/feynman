// The Review screen (spec: Scope & Budget » Spaced review, DEC-37): the due cards one at a time.
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { listReviewSession, recordReview, setCardSuspended } from "../ipc/review";
import type { ReviewSessionCard } from "../ipc/types";
import { isTypingTarget } from "../keyboard/shortcuts";
import { Markdown } from "../lesson/Markdown";
import { rateCard, type RatingKey } from "../review/scheduler";
import { en } from "../strings/en";

const t = en.review;

const RATING_BUTTONS = [
  { key: 1, label: t.ratings.again },
  { key: 2, label: t.ratings.hard },
  { key: 3, label: t.ratings.good },
  { key: 4, label: t.ratings.easy },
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
      setError(t.rateFailed(String(reason)));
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
      setError(t.suspendFailed(String(reason)));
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
        <h1>{t.title}</h1>
        <p role="alert">{t.loadFailed(loadFailure)}</p>
      </main>
    );
  }
  if (cards === undefined) {
    return (
      <main>
        <h1>{t.title}</h1>
        <p>{t.loading}</p>
      </main>
    );
  }
  if (!card) {
    return (
      <main>
        <h1>{t.title}</h1>
        <p>{cards.length === 0 ? t.nothingDue : t.finished}</p>
        <p>
          <Link to="/">{t.backHome}</Link>
        </p>
      </main>
    );
  }

  return (
    <main>
      <h1>{t.title}</h1>
      <p>
        {t.position(index + 1, cards.length)}
        {card.isNew && t.newSuffix}
      </p>
      <section aria-label={t.front}>
        <Markdown text={card.front} />
      </section>
      {revealed ? (
        <>
          <section aria-label={t.back} ref={backBox} tabIndex={-1}>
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
                {t.ratingLabel(label, key)}
              </button>
            ))}
          </p>
        </>
      ) : (
        <p>
          <button ref={showButton} type="button" onClick={reveal}>
            {t.showAnswer}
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
          {t.suspend}
        </button>{" "}
        <Link to={`/course/${card.courseId}/${card.lessonId}`}>{t.openLesson}</Link>
      </p>
      {error !== undefined && <p role="alert">{error}</p>}
    </main>
  );
}
