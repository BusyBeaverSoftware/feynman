// @vitest-environment node
// The accessibility floor's colour half (spec: Style & Feel » Interaction principles and accessibility floor):
// WCAG AA in both themes, read from tokens.css itself so the test cannot drift from what ships.
// (Node, not jsdom: it reads the file from disk, and Vitest hands CSS imports to tests empty.)
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("./tokens.css", import.meta.url), "utf8");

/** The `--color-*` declarations of the first rule whose selector is exactly `selector`. */
function colourTokens(selector: string): Map<string, string> {
  const escaped = selector.replace(/[[\]"]/g, (char) => `\\${char}`);
  const block = new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`).exec(css)?.[1];
  if (block === undefined) throw new Error(`tokens.css has no ${selector} rule`);
  const tokens = new Map<string, string>();
  for (const [, name = "", value = ""] of block.matchAll(/--(color-[\w-]+)\s*:\s*([^;]+);/g)) {
    tokens.set(name, value.trim());
  }
  return tokens;
}

const light = colourTokens(":root");
// The dark rule overrides colours only; anything it leaves out falls back to light.
const dark = new Map([...light, ...colourTokens(':root[data-theme="dark"]')]);
const THEMES = { light, dark };

/** WCAG 2.x relative luminance of a #rrggbb colour. */
function luminance(hex: string): number {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!match) throw new Error(`${hex} is not a #rrggbb colour`);
  const [r = 0, g = 0, b = 0] = match.slice(1).map((pair) => {
    const channel = parseInt(pair, 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

type Pair = readonly [foreground: string, background: string];

const SURFACES = ["bg", "surface", "surface-sunken"];

/** Body text: 4.5:1. */
const BODY_TEXT: readonly Pair[] = [
  ...SURFACES.map((surface) => ["text", surface] as const),
  ["text-muted", "bg"],
  ["text-muted", "surface"],
  ["text-muted", "surface-sunken"], // the ungraded and pending badges
  ["accent", "bg"], // links
  ["accent", "surface-sunken"], // links in a callout
  ["accent", "surface"],
  ["on-accent", "accent"], // the primary button's label
  ["correct", "correct-bg"], // outcome badges
  ["partial", "partial-bg"],
  ["incorrect", "incorrect-bg"],
  ["incorrect", "bg"], // alerts
  ["incorrect", "surface"],
];

/** Large text (headings): 3:1. */
const LARGE_TEXT: readonly Pair[] = [
  ["text", "bg"],
  ["text", "surface"],
  ["text-muted", "bg"],
  ["text-muted", "surface"],
];

/** The 2 px focus ring sits just outside the control, so it is measured against what surrounds it: 3:1. */
const FOCUS_RING: readonly Pair[] = [
  ...SURFACES.map((surface) => ["focus", surface] as const),
  ["focus", "correct-bg"],
  ["focus", "partial-bg"],
  ["focus", "incorrect-bg"],
];

/** The edges that show where a control is (WCAG 1.4.11), and disabled labels, kept legible: 3:1. */
const NON_TEXT: readonly Pair[] = [
  ...SURFACES.map((surface) => ["control-border", surface] as const),
  ["disabled-text", "bg"],
  ["disabled-text", "surface"],
  ["disabled-text", "surface-sunken"], // a disabled button's label
];

function expectContrast(tokens: Map<string, string>, [fg, bg]: Pair, minimum: number) {
  const foreground = tokens.get(`color-${fg}`);
  const background = tokens.get(`color-${bg}`);
  expect(foreground, `--color-${fg}`).toBeDefined();
  expect(background, `--color-${bg}`).toBeDefined();
  const ratio = contrastRatio(foreground ?? "", background ?? "");
  expect(ratio, `--color-${fg} on --color-${bg} is ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(minimum);
}

describe("contrastRatio", () => {
  it("matches the WCAG reference values", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#ffffff", "#ffffff")).toBeCloseTo(1, 5);
    expect(contrastRatio("#767676", "#ffffff")).toBeCloseTo(4.54, 2);
  });
});

describe.each(Object.entries(THEMES))("the %s theme", (_name, tokens) => {
  it("defines the same colour tokens as light", () => {
    expect([...tokens.keys()].sort()).toEqual([...light.keys()].sort());
  });

  it.each(BODY_TEXT)("body text: %s on %s is at least 4.5:1", (fg, bg) => {
    expectContrast(tokens, [fg, bg], 4.5);
  });

  it.each(LARGE_TEXT)("large text: %s on %s is at least 3:1", (fg, bg) => {
    expectContrast(tokens, [fg, bg], 3);
  });

  it.each(FOCUS_RING)("focus ring: %s against %s is at least 3:1", (fg, bg) => {
    expectContrast(tokens, [fg, bg], 3);
  });

  it.each(NON_TEXT)("non-text: %s on %s is at least 3:1", (fg, bg) => {
    expectContrast(tokens, [fg, bg], 3);
  });
});

it("draws focus rings 2 px wide", () => {
  expect(css).toMatch(/--focus-ring-width:\s*2px;/);
});
