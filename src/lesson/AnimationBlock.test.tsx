import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { STEP_MS } from "./animation";
import { AnimationBlock } from "./AnimationBlock";

const svg = (n: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="${String(n)}" height="1"><animate attributeName="x" dur="1s"/></rect></svg>`;
const steps = [1, 2, 3].map((n) => ({ svg: svg(n), narration: `Stage ${String(n)}.` }));

function show() {
  render(<AnimationBlock steps={steps} alt="A bar grows." caption="Watch the bar." />);
  const image = () => screen.getByRole("img");
  const shown = () => decodeURIComponent(image().getAttribute("src") ?? "");
  return { image, shown };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("AnimationBlock", () => {
  it("starts still on the first step, with its narration, the caption and the position", () => {
    const { image, shown } = show();
    expect(image()).toHaveAccessibleName("A bar grows. Step 1 of 3");
    expect(shown()).toContain('width="1"');
    expect(screen.getByText("Stage 1.")).toBeInTheDocument();
    expect(screen.getByText("Watch the bar.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Previous" })).toBeDisabled();
  });

  it("steps forward and back", () => {
    const { shown } = show();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(shown()).toContain('width="2"');
    expect(screen.getByText("Step 2 of 3")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    expect(screen.getByText("Stage 1.")).toBeInTheDocument();
  });

  it("plays through every step, stops at the end, and replays from the start", () => {
    vi.useFakeTimers();
    show();
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    expect(screen.getByRole("button", { name: "Pause" })).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(STEP_MS);
    });
    expect(screen.getByText("Stage 2.")).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(STEP_MS * 5);
    });
    expect(screen.getByText("Stage 3.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Replay" }));
    expect(screen.getByText("Stage 1.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pause" })).toBeInTheDocument();
  });

  it("pauses where it is", () => {
    vi.useFakeTimers();
    show();
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    act(() => {
      vi.advanceTimersByTime(STEP_MS * 3);
    });
    expect(screen.getByText("Stage 1.")).toBeInTheDocument();
  });

  it("shows each step still for a reader who asks for reduced motion", () => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn((query: string) => ({ matches: query === "(prefers-reduced-motion: reduce)" })),
    );
    const { shown } = show();
    expect(shown()).not.toContain("animate");
    expect(shown()).toContain('width="1"');
  });
});
