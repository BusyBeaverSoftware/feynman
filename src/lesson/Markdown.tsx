// The renderer for every RichText field (spec: Platform & Stack » Process architecture and repository layout).
// KaTeX's stylesheet is imported in main.tsx: this module is also loaded by Node (`npm run gen:schemas`).
import MarkdownIt from "markdown-it";
import type { RichText } from "../activities/core/types";
import { mathPlugin } from "./math";

// No images or links: the webview has no CSP, so an image would fetch any URL the model wrote,
// and a clicked link would navigate the app's own webview away.
const md = new MarkdownIt("default", { html: false, linkify: false, typographer: false });
md.disable(["image"]);
md.renderer.rules.link_open = () => "";
md.renderer.rules.link_close = () => "";
md.use(mathPlugin);

// A sanctioned use of dangerouslySetInnerHTML: `html: false` escapes every tag in the source, so the
// output contains only markdown-it's own elements and KaTeX's markup. KaTeX escapes what it is given,
// which is never raw HTML, and `trust` is off.

/** RichText as blocks: paragraphs, lists, tables, code. */
export function Markdown({ text }: { text: RichText }) {
  return <div className="md" dangerouslySetInnerHTML={{ __html: md.render(text) }} />;
}

/** RichText inside a control or a sentence: no block elements. */
export function InlineMarkdown({ text }: { text: RichText }) {
  return <span className="md-inline" dangerouslySetInnerHTML={{ __html: md.renderInline(text) }} />;
}
