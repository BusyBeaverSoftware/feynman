// An `animation` block: SVG steps shown one at a time, each of which may move (SMIL), with Play, Previous and Next.
// It never starts by itself. For readers who ask for reduced motion, each step is shown still.
import { useEffect, useMemo, useState } from "react";
import { en } from "../strings/en";
import { STEP_MS, withoutMotion, type AnimationStep } from "./animation";
import { svgDataUrl } from "./svg";

const t = en.animation;

function prefersReducedMotion(): boolean {
  // jsdom has no matchMedia.
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function AnimationBlock({ steps, alt, caption }: { steps: AnimationStep[]; alt: string; caption: string }) {
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  // Bumped on every change of step, so the <img> is remounted and its motion starts from the beginning.
  const [run, setRun] = useState(0);
  const still = useMemo(prefersReducedMotion, []);
  const sources = useMemo(
    () => steps.map((step) => svgDataUrl(still ? withoutMotion(step.svg) : step.svg)),
    [steps, still],
  );
  const last = steps.length - 1;

  const go = (next: number) => {
    setIndex(Math.max(0, Math.min(last, next)));
    setRun((n) => n + 1);
  };

  useEffect(() => {
    if (!playing) return;
    if (index >= last) {
      setPlaying(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setIndex((i) => i + 1);
      setRun((n) => n + 1);
    }, STEP_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [playing, index, last]);

  const play = () => {
    if (playing) {
      setPlaying(false);
      return;
    }
    if (index >= last) go(0);
    setPlaying(true);
  };

  const step = steps[index];
  return (
    <figure className="animation">
      <div className="paper">
        <img key={run} src={sources[index]} alt={`${alt} ${t.stepOf(index + 1, steps.length)}`} />
      </div>
      <div className="animation-controls">
        <button type="button" onClick={play}>
          {playing ? t.pause : index >= last ? t.replay : t.play}
        </button>
        <button
          type="button"
          onClick={() => {
            setPlaying(false);
            go(index - 1);
          }}
          disabled={index === 0}
        >
          {t.previous}
        </button>
        <button
          type="button"
          onClick={() => {
            setPlaying(false);
            go(index + 1);
          }}
          disabled={index >= last}
        >
          {t.next}
        </button>
        <span className="animation-position">{t.stepOf(index + 1, steps.length)}</span>
      </div>
      <p className="animation-narration" aria-live="polite">
        {step?.narration}
      </p>
      <figcaption>{caption}</figcaption>
    </figure>
  );
}
