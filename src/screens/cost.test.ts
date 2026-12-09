import { describe, expect, it } from "vitest";
import { formatEstimate, formatUsd, needsConfirm } from "./cost";

describe("cost display", () => {
  it.each([
    [0, "$0.00"],
    [0.004, "$0.00"],
    [3.456, "$3.46"],
    [1234.5, "$1,234.50"],
  ])("formats %d as %s", (usd, text) => {
    expect(formatUsd(usd)).toBe(text);
  });

  it.each([
    [0.004, "< $0.01"],
    [0.01, "$0.01"],
    [2.4, "$2.40"],
  ])("formats an estimate of %d as %s", (usd, text) => {
    expect(formatEstimate(usd)).toBe(text);
  });

  it.each([
    [0.99, false],
    [1, false],
    [1.01, true],
  ])("asks about an estimate of %d against a threshold of 1: %s", (estimate, asks) => {
    expect(needsConfirm(estimate, 1)).toBe(asks);
  });
});
