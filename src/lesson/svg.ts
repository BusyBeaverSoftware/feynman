// The rules for SVG the model draws, for `illustration` and `animation` blocks (spec: Platform & Stack » Media
// pipeline, Drawn illustrations). The view shows the SVG only through an <img>, where scripts never run and nothing
// outside it loads; these checks keep the drawing self-contained anyway, so a bad one is repaired rather than shown
// broken.

export const MAX_SVG_LENGTH = 20_000;

const SVG_NS = "http://www.w3.org/2000/svg";

/** Shapes, text, grouping and paint servers. */
const STILL_ELEMENTS = [
  "svg",
  "g",
  "defs",
  "title",
  "desc",
  "path",
  "rect",
  "circle",
  "ellipse",
  "line",
  "polyline",
  "polygon",
  "text",
  "tspan",
  "marker",
  "linearGradient",
  "radialGradient",
  "stop",
  "clipPath",
  "mask",
  "pattern",
  "symbol",
  "use",
];

/** SMIL, for `animation` blocks only. */
const ANIMATION_ELEMENTS = ["animate", "animateTransform", "animateMotion", "set", "mpath"];

export interface SvgIssue {
  message: string;
}

/**
 * What is wrong with `svg` as a drawing: too long, not one well-formed <svg> element with a viewBox, or using an
 * element, event handler or reference outside the drawing. `animated` also allows SMIL.
 */
export function svgIssues(svg: string, { animated = false } = {}): SvgIssue[] {
  if (svg.length > MAX_SVG_LENGTH) {
    return [{ message: `The SVG is ${String(svg.length)} characters; at most ${String(MAX_SVG_LENGTH)}.` }];
  }
  // Checked where the lesson is validated, in the webview or jsdom; there is no DOMParser in plain Node.
  if (typeof DOMParser === "undefined") return [];

  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  const root = doc.documentElement;
  if (doc.getElementsByTagName("parsererror").length > 0 || root.localName !== "svg") {
    return [{ message: "The SVG is not one well-formed <svg> element." }];
  }
  if (root.namespaceURI !== SVG_NS) return [{ message: `The <svg> element needs xmlns="${SVG_NS}".` }];
  if (!root.hasAttribute("viewBox")) return [{ message: "The <svg> element needs a viewBox." }];

  const allowed = new Set(animated ? [...STILL_ELEMENTS, ...ANIMATION_ELEMENTS] : STILL_ELEMENTS);
  const problems = new Set<string>();
  for (const element of [root, ...Array.from(root.getElementsByTagName("*"))]) {
    if (element.namespaceURI !== SVG_NS || !allowed.has(element.localName)) {
      problems.add(
        ANIMATION_ELEMENTS.includes(element.localName)
          ? `<${element.localName}> moves; use an animation block for motion.`
          : `<${element.localName}> is not allowed; draw with shapes, paths and text.`,
      );
    }
    for (const attribute of Array.from(element.attributes)) {
      const name = attribute.localName.toLowerCase();
      if (name.startsWith("on")) problems.add(`The ${attribute.name} attribute is not allowed.`);
      if (name === "href" && !attribute.value.startsWith("#")) {
        problems.add("An href may only point inside the drawing (#id).");
      }
      if (/url\(\s*['"]?(?!#)/i.test(attribute.value)) {
        problems.add("A url() may only point inside the drawing (url(#id)).");
      }
    }
  }
  return Array.from(problems, (message) => ({ message }));
}

/** The SVG as an <img> source. */
export function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
