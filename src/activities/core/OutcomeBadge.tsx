// How an outcome is shown (spec: Style & Feel » Interaction principles and accessibility floor): never by
// colour alone. Each has its own icon (check, half-circle, cross) and a word; the word carries the meaning,
// the icon repeats it in shape, and the colour (theme/base.css) repeats it a third time.
// The icons are SVG rather than ✓ ◐ ✗ characters, which not every Linux font set can draw.
import type { ReactNode } from "react";
import { en } from "../../strings/en";
import type { Outcome } from "./types";

const STROKE = { fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" } as const;

const ICONS: Record<Outcome, { name: string; shape: ReactNode }> = {
  correct: { name: "check", shape: <path d="M3 8.5l3.25 3.25L13 4.5" {...STROKE} strokeLinejoin="round" /> },
  partial: {
    name: "half-circle",
    shape: (
      <>
        <circle cx="8" cy="8" r="6" {...STROKE} strokeWidth={1.5} />
        <path d="M8 2a6 6 0 0 0 0 12z" fill="currentColor" />
      </>
    ),
  },
  incorrect: { name: "cross", shape: <path d="M4 4l8 8M12 4l-8 8" {...STROKE} /> },
  ungraded: { name: "dot", shape: <circle cx="8" cy="8" r="3" fill="currentColor" /> },
  pending: {
    name: "ellipsis",
    shape: (
      <>
        <circle cx="3" cy="8" r="1.5" fill="currentColor" />
        <circle cx="8" cy="8" r="1.5" fill="currentColor" />
        <circle cx="13" cy="8" r="1.5" fill="currentColor" />
      </>
    ),
  },
};

/** The word for an outcome, as the badge shows it. */
export function outcomeWord(outcome: Outcome): string {
  return en.outcome[outcome];
}

/** The icon alone: decorative, as the word next to it carries the meaning. */
export function OutcomeIcon({ outcome }: { outcome: Outcome }) {
  const icon = ICONS[outcome];
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false" data-icon={icon.name}>
      {icon.shape}
    </svg>
  );
}

export function OutcomeBadge({ outcome }: { outcome: Outcome }) {
  return (
    <p className={`outcome-badge outcome-badge--${outcome}`}>
      <OutcomeIcon outcome={outcome} />
      <strong>{outcomeWord(outcome)}</strong>
    </p>
  );
}

/** An inline mark for one item (a span, so it fits inside labels and list items); `children` follow the word. */
export function OutcomeMark({ outcome, children }: { outcome: Outcome; children?: ReactNode }) {
  return (
    <span className={`outcome-mark outcome-mark--${outcome}`}>
      <OutcomeIcon outcome={outcome} /> <strong>{outcomeWord(outcome)}</strong>
      {children}
    </span>
  );
}
