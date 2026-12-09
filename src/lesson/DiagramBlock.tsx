// A `diagram` block: Mermaid source drawn as SVG (spec: Platform & Stack » Media pipeline).
import { useEffect, useId, useState } from "react";
import type { Mermaid } from "mermaid";

let initialized = false;

/** Mermaid, loaded on first use to keep its large bundle out of start-up. */
async function loadMermaid(): Promise<Mermaid> {
  const { default: mermaid } = await import("mermaid");
  if (!initialized) {
    mermaid.initialize({ startOnLoad: false, securityLevel: "strict", suppressErrorRendering: true });
    initialized = true;
  }
  return mermaid;
}

// Strict mode keeps the links a diagram declares, and a clicked one would navigate the app's own
// webview away. A template's content is inert, so nothing loads while it is edited.
function withoutLinks(svg: string): string {
  const template = document.createElement("template");
  template.innerHTML = svg;
  for (const link of template.content.querySelectorAll("a")) {
    link.removeAttribute("href");
    link.removeAttribute("xlink:href");
  }
  return template.innerHTML;
}

/** The outcome of drawing `source`; `svg` is null when Mermaid rejected it. */
type Drawing = { source: string; svg: string | null };

export function DiagramBlock({ mermaid: source, caption }: { mermaid: string; caption: string }) {
  // React's ids hold colons, which Mermaid's selectors reject.
  const id = "diagram-" + useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const [drawing, setDrawing] = useState<Drawing | null>(null);

  useEffect(() => {
    let ignore = false;
    async function draw() {
      let svg: string | null = null;
      try {
        const mermaid = await loadMermaid();
        await mermaid.parse(source);
        svg = withoutLinks((await mermaid.render(id, source)).svg);
      } catch {
        // The source is shown instead.
      }
      if (!ignore) setDrawing({ source, svg });
    }
    void draw();
    return () => {
      ignore = true;
    };
  }, [id, source]);

  // A drawing of an earlier source is not shown for this one.
  const current = drawing?.source === source ? drawing : null;

  return (
    <figure>
      {current === null ? (
        <p>Drawing diagram…</p>
      ) : current.svg === null ? (
        <details>
          <summary>Diagram source</summary>
          <pre>
            <code>{source}</code>
          </pre>
        </details>
      ) : (
        // A sanctioned use of dangerouslySetInnerHTML: the SVG is Mermaid's own, and its strict mode
        // sanitizes the labels with DOMPurify.
        <div role="img" aria-label={caption} dangerouslySetInnerHTML={{ __html: current.svg }} />
      )}
      <figcaption>{caption}</figcaption>
    </figure>
  );
}
