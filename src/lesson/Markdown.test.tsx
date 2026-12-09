import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { InlineMarkdown, Markdown } from "./Markdown";

const block = (text: string) => render(<Markdown text={text} />).container;
const inline = (text: string) => render(<InlineMarkdown text={text} />).container;

describe("Markdown", () => {
  it("renders bold text, a pipe table and a fenced code block", () => {
    const container = block("**bold**\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n```\nlet x = 1;\n```");

    expect(container.querySelector("strong")).toHaveTextContent("bold");
    expect([...container.querySelectorAll("table td")].map((cell) => cell.textContent)).toEqual(["1", "2"]);
    expect(container.querySelector("pre > code")).toHaveTextContent("let x = 1;");
  });
});

describe("InlineMarkdown", () => {
  it("renders inline markup with no block elements around it", () => {
    const container = inline("**bold** and `code`");

    expect(container.firstElementChild?.innerHTML).toBe("<strong>bold</strong> and <code>code</code>");
  });
});

describe("maths", () => {
  it("renders $…$ with KaTeX and $$…$$ as display maths", () => {
    expect(block("$E=mc^2$").querySelector(".katex")).not.toBeNull();
    expect(block("$E=mc^2$").querySelector(".katex-display")).toBeNull();
    expect(block("$$\\int_0^1 x\\,dx$$").querySelector(".katex-display")).not.toBeNull();
    expect(inline("$E=mc^2$").querySelector(".katex")).not.toBeNull();
  });

  it.each(["costs $5 and $10", "`$x$`", "\\$5"])("leaves %j as text", (source) => {
    expect(block(source).querySelector(".katex")).toBeNull();
    expect(inline(source).querySelector(".katex")).toBeNull();
  });
});

describe.each([
  ["Markdown", block],
  ["InlineMarkdown", inline],
])("%s with untrusted source", (_name, show) => {
  it("shows raw HTML as text", () => {
    const source = "<script>alert(1)</script> <img src=x onerror=alert(1)>";
    const container = show(source);

    expect(container.querySelector("script, img")).toBeNull();
    expect(container).toHaveTextContent(source);
  });

  it("makes no image element from a Markdown image", () => {
    expect(show("![a](https://example.com/x.png)").querySelector("img")).toBeNull();
  });

  it.each(["[text](https://example.com)", "[text][ref]\n\n[ref]: https://example.com"])(
    "renders only the text of the link %j",
    (source) => {
      const container = show(source);

      expect(container.querySelector("a")).toBeNull();
      expect(container).toHaveTextContent("text");
    },
  );

  it("makes no link element from an autolink", () => {
    expect(show("<https://example.com>").querySelector("a")).toBeNull();
  });
});
