// A markdown-it rule for KaTeX: `$…$` is inline maths and `$$…$$` is display maths. Written here
// because a math plugin package is not on the spec's dependency list.
import katex from "katex";
import type { MarkdownIt, StateInline } from "markdown-it";

/** The next `delimiter` from `from` that is not part of a backslash escape such as `\$`; -1 if none. */
function findClose(src: string, delimiter: string, from: number, end: number): number {
  for (let at = from; at <= end - delimiter.length; at++) {
    if (src[at] === "\\") at++;
    else if (src.startsWith(delimiter, at)) return at;
  }
  return -1;
}

// Returning false leaves the `$` as text.
function math(state: StateInline, silent: boolean): boolean {
  const { src, pos, posMax } = state;
  if (src[pos] !== "$") return false;
  const display = src[pos + 1] === "$";
  const delimiter = display ? "$$" : "$";
  const start = pos + delimiter.length;
  const close = findClose(src, delimiter, start, posMax);
  if (close === -1) return false;
  const content = src.slice(start, close);
  const after = close + delimiter.length;
  if (!content.trim()) return false;
  // Currency is common in lesson text, so a single `$` must hug its formula and the closing one is
  // never followed by a digit: "$5 and $10" stays text. `$$` may stand on lines of its own.
  if (!display && (/^\s|\s$/.test(content) || /\d/.test(src.charAt(after)))) return false;
  if (!silent) {
    const token = state.push("math_inline", "math", 0);
    token.content = content;
    token.meta = { display };
  }
  state.pos = after;
  return true;
}

export function mathPlugin(md: MarkdownIt): void {
  md.inline.ruler.after("escape", "math", math);
  md.renderer.rules.math_inline = (tokens, index) => {
    const token = tokens[index];
    // `trust` stays false, so \href and \includegraphics are off. A bad formula shows as red source.
    return katex.renderToString(token?.content ?? "", {
      displayMode: (token?.meta as { display: boolean } | undefined)?.display ?? false,
      throwOnError: false,
      output: "htmlAndMathml",
    });
  };
}
