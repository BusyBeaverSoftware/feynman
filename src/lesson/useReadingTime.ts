// Reading time for the open lesson: counted while the window is focused and the document visible,
// and saved to the backend in batches.
import { useEffect } from "react";
import { addReadingTime } from "../ipc/db";

/** Spec: Scope & Budget » Progress statistics. After this long without input the clock stops. */
const IDLE_MS = 600_000;
// PLACEHOLDER (DECISIONS.md, #135): the three below.
const TICK_MS = 1_000;
const MAX_TICK_MS = 5_000;
const FLUSH_MS = 30_000;

const INPUT_EVENTS = ["keydown", "pointerdown", "pointermove", "wheel"] as const;

function active(): boolean {
  return document.hasFocus() && document.visibilityState === "visible";
}

/** Times the lesson while it is open and saves the time every 30 s and when it is left. */
export function useReadingTime(lessonId: string | undefined): void {
  useEffect(() => {
    if (lessonId === undefined) return;
    let pending = 0;
    let lastTick = Date.now();
    let lastInput = lastTick;

    const flush = () => {
      if (pending <= 0) return;
      const ms = Math.round(pending);
      pending = 0;
      void addReadingTime(lessonId, ms).catch(() => undefined); // best effort
    };
    const tick = () => {
      const now = Date.now();
      if (active()) {
        const counted = Math.min(now, lastInput + IDLE_MS) - lastTick;
        pending += Math.min(Math.max(0, counted), MAX_TICK_MS);
      }
      lastTick = now;
    };
    const onInput = () => {
      const now = Date.now();
      if (now - lastInput > IDLE_MS) lastTick = now; // the idle gap is not counted
      lastInput = now;
    };
    const onFocus = () => {
      const now = Date.now();
      lastInput = now;
      lastTick = now;
    };
    const onBlur = () => {
      tick();
      flush();
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        tick();
        flush();
      } else {
        lastTick = Date.now();
      }
    };

    const tickTimer = setInterval(tick, TICK_MS);
    const flushTimer = setInterval(() => {
      tick(); // bring the count up to date first
      flush();
    }, FLUSH_MS);
    for (const name of INPUT_EVENTS) window.addEventListener(name, onInput);
    window.addEventListener("scroll", onInput, { capture: true, passive: true });
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onBlur);
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      clearInterval(tickTimer);
      clearInterval(flushTimer);
      for (const name of INPUT_EVENTS) window.removeEventListener(name, onInput);
      window.removeEventListener("scroll", onInput, { capture: true });
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("visibilitychange", onVisibility);
      tick();
      flush();
    };
  }, [lessonId]);
}
