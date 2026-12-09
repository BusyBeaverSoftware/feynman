import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { OutcomeBadge } from "./OutcomeBadge";
import type { Outcome } from "./types";

function badge(outcome: Outcome) {
  const { container } = render(<OutcomeBadge outcome={outcome} />);
  const root = container.firstElementChild;
  const icon = root?.querySelector("svg");
  return { root, icon, word: root?.textContent ?? "", shape: icon?.innerHTML ?? "" };
}

describe("OutcomeBadge", () => {
  it.each([
    ["correct", "check", "Correct"],
    ["partial", "half-circle", "Partly correct"],
    ["incorrect", "cross", "Not quite"],
  ] as const)("shows %s with the %s icon and the word %s", (outcome, iconName, word) => {
    const shown = badge(outcome);
    expect(shown.icon).toHaveAttribute("data-icon", iconName);
    expect(shown.icon).toHaveAttribute("aria-hidden", "true"); // the word is what is read out
    expect(shown.word).toBe(word);
    expect(shown.root).toHaveClass(`outcome-badge--${outcome}`);
  });

  it("gives correct, partial and incorrect each a distinct icon and word, so colour is never needed", () => {
    const shown = (["correct", "partial", "incorrect"] as const).map(badge);
    expect(new Set(shown.map(({ shape }) => shape)).size).toBe(3);
    expect(new Set(shown.map(({ word }) => word)).size).toBe(3);
    for (const { shape, word } of shown) {
      expect(shape).not.toBe("");
      expect(word).not.toBe("");
    }
  });

  it("labels the outcomes that are not graded yet", () => {
    expect(badge("ungraded").word).toBe("Self-checked");
    expect(badge("pending").word).toBe("Grading");
  });
});
