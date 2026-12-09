// @vitest-environment node
// What the stylesheets promise that jsdom cannot see, since Vitest hands CSS imports to tests empty.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const read = (name: string) => readFileSync(new URL(name, import.meta.url), "utf8");
const tokens = read("./tokens.css");
const base = read("./base.css");

/** The declarations of the rule whose selector is exactly `selector`. */
function rule(css: string, selector: string): string {
  const start = css.indexOf(`\n${selector} {`);
  if (start < 0) throw new Error(`no ${selector} rule`);
  return css.slice(start, css.indexOf("}", start));
}

it("holds the reader column to a 72-character measure", () => {
  expect(tokens).toMatch(/--measure:\s*72ch;/);
  expect(rule(base, ".lesson")).toMatch(/max-width:\s*var\(--measure\);/);
});

it("draws the focus ring 2 px wide in the focus colour", () => {
  expect(tokens).toMatch(/--focus-ring-width:\s*2px;/);
  expect(rule(base, ":focus-visible")).toMatch(/outline:\s*var\(--focus-ring-width\) solid var\(--color-focus\);/);
});

it("uses only colour tokens in the element styles, so both themes stay checked", () => {
  expect(base).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
});
