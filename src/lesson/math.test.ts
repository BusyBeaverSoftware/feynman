import MarkdownIt from "markdown-it";
import { describe, expect, it } from "vitest";
import { mathPlugin } from "./math";

const md = new MarkdownIt("default", { html: false });
md.use(mathPlugin);

/** The formulas the rule found in `source`. */
function formulas(source: string) {
  return md
    .parseInline(source, {})
    .flatMap((token) => token.children ?? [])
    .filter((token) => token.type === "math_inline")
    .map((token) => ({ content: token.content, ...(token.meta as { display: boolean }) }));
}

describe("mathPlugin", () => {
  it.each([
    ["$E=mc^2$", "E=mc^2", false],
    ["so $a_1 + b_2$, then", "a_1 + b_2", false],
    ["$x$ and 5", "x", false],
    ["$a\\$b$", "a\\$b", false],
    ["$$\\int_0^1 x\\,dx$$", "\\int_0^1 x\\,dx", true],
    ["$$\na + b\n$$", "\na + b\n", true],
    ["the sum\n$$a +\nb$$", "a +\nb", true],
  ])("reads %j as maths", (source, content, display) => {
    expect(formulas(source)).toEqual([{ content, display }]);
  });

  it.each([
    "costs $5 and $10",
    "$ x$",
    "$x $",
    "$x$2",
    "$",
    "$$",
    "$$$$",
    "$$ $$",
    "an open $x",
    "an open $$x",
    "`$x$`",
    "\\$5",
    "\\$x\\$",
    "$$a\n\nb$$",
  ])("leaves %j as text", (source) => {
    expect(md.render(source)).not.toContain("katex");
  });

  it("still finds maths after a price", () => {
    expect(formulas("$5 buys $n$ pens")).toEqual([{ content: "n", display: false }]);
  });

  it("shows a bad formula as its source without throwing", () => {
    const html = md.render("$\\frac{$");

    expect(html).toContain("katex-error");
    expect(html).toContain("\\frac{");
  });

  it("makes no link or image from a formula", () => {
    const html = md.render("$\\href{https://example.com}{x}$ $\\includegraphics{https://example.com/x.png}$");

    expect(html).not.toMatch(/<a |<img /);
  });
});
