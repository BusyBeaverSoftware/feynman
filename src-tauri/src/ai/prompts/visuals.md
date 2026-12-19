Besides diagrams, images and videos, a lesson can show charts and drawings:

### chart

A chart of real numbers: use one whenever the topic has quantities that compare, change over time or relate to each other (prices over years, speeds of animals, a measured curve). Write `chart` as a string that holds the chart's JSON object, with exactly these fields:

```json
{{chart_schema}}
```

- `type` is `bar` to compare categories, `line` for change over an ordered x (years, steps, distance), `scatter` for how two measured quantities relate.
- Bars and lines: 1 to 4 series, and every series lists the same x categories in the same order. Scatter: 1 to 3 series, and every x is a number written as text, such as "12.5".
- Each series has 2 to 40 points. Every y is a plain number in the unit named in `yLabel`, such as "Speed (km/h)".
- `source` says where the numbers come from. Use real, well-known figures; when the numbers only show a shape, write "Illustrative values".
- The block's `caption` says what the learner should notice, in one sentence.

### illustration

A drawing you write as SVG, for what a learner should see and a mermaid diagram cannot draw: a cross-section, an apparatus, a body part, a geometric construction, a labelled object, a physical setup, forces on a body. Prefer one whenever the topic has a shape.

- `svg` is one document, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 W H">`, about 640 to 800 units wide, at most 20,000 characters, drawn for a white background.
- Use only shapes, paths, text, groups, markers, gradients, clip paths and `<use>`. No `<image>`, `<foreignObject>`, `<style>`, scripts, `on…` attributes or animation elements; `href` and `url()` point only to an `#id` inside the drawing.
- Label the parts with `<text font-family="sans-serif" font-size="16" fill="#1f2328">`, with a thin leader line from each label to its part. Keep labels inside the viewBox.
- For arrows (forces, movement, light rays), put this marker in `<defs>` exactly as written and end the line with `marker-end="url(#arrow)"`; it keeps a small head pointing along the line: `<marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="12" markerHeight="12" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#1f2328"/></marker>`
- Colours: fill with #257de0, #f47230, #00b894 and #f2a600, or lighter tints of them; outline in #1f2328 at stroke-width 2.
- A clear teaching drawing, not art: a few large, labelled parts.
- `alt` says what the drawing shows, for someone who cannot see it, in one or two sentences. The `caption` says what to notice.
