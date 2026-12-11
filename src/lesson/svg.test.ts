import { describe, expect, it } from "vitest";
import { MAX_SVG_LENGTH, svgDataUrl, svgIssues } from "./svg";

const NS = 'xmlns="http://www.w3.org/2000/svg"';
const drawing = (body: string, attributes = `${NS} viewBox="0 0 100 100"`) => `<svg ${attributes}>${body}</svg>`;
const messages = (svg: string, animated = false) => svgIssues(svg, { animated }).map((issue) => issue.message);

describe("svgIssues", () => {
  it("accepts shapes, text, markers, gradients and internal references", () => {
    const svg = drawing(
      '<defs><marker id="m"><path d="M0,0 L5,5"/></marker><linearGradient id="g"><stop offset="0"/></linearGradient></defs>' +
        '<rect width="10" height="10" fill="url(#g)"/><line x1="0" y1="0" x2="5" y2="5" marker-end="url(#m)"/>' +
        '<text font-family="sans-serif">Lens<tspan>focus</tspan></text><use href="#m"/>',
    );
    expect(messages(svg)).toEqual([]);
  });

  it.each([
    ["is not XML", "<svg", "The SVG is not one well-formed <svg> element."],
    ["is not an <svg>", `<g ${NS}/>`, "The SVG is not one well-formed <svg> element."],
    [
      "has no namespace",
      drawing("", 'viewBox="0 0 1 1"'),
      'The <svg> element needs xmlns="http://www.w3.org/2000/svg".',
    ],
    ["has no viewBox", drawing("", NS), "The <svg> element needs a viewBox."],
    [
      "has a script",
      drawing("<script>alert(1)</script>"),
      "<script> is not allowed; draw with shapes, paths and text.",
    ],
    [
      "embeds HTML",
      drawing('<foreignObject><div xmlns="http://www.w3.org/1999/xhtml"/></foreignObject>'),
      "<foreignObject> is not allowed; draw with shapes, paths and text.",
    ],
    [
      "has a <style>",
      drawing("<style>@import url(x.css)</style>"),
      "<style> is not allowed; draw with shapes, paths and text.",
    ],
    ["has an event handler", drawing('<rect onclick="x()"/>'), "The onclick attribute is not allowed."],
    [
      "links outside",
      drawing('<use href="https://example.com/a.svg#x"/>'),
      "An href may only point inside the drawing (#id).",
    ],
    [
      "loads a pattern from outside",
      drawing('<rect fill="url(https://x/y)"/>'),
      "A url() may only point inside the drawing (url(#id)).",
    ],
    [
      "moves",
      drawing('<circle><animate attributeName="r"/></circle>'),
      "<animate> moves; use an animation block for motion.",
    ],
  ])("rejects an SVG that %s", (_name, svg, message) => {
    expect(messages(svg)).toContain(message);
  });

  it("allows SMIL in an animation", () => {
    expect(messages(drawing('<circle><animate attributeName="r" dur="2s"/></circle>'), true)).toEqual([]);
  });

  it("reports one problem once, however often it occurs", () => {
    expect(messages(drawing('<rect onclick="a()"/><rect onclick="b()"/>'))).toHaveLength(1);
  });

  it("rejects an SVG over the size cap before parsing it", () => {
    const svg = drawing(`<desc>${"x".repeat(MAX_SVG_LENGTH)}</desc>`);
    expect(messages(svg)).toEqual([`The SVG is ${String(svg.length)} characters; at most ${String(MAX_SVG_LENGTH)}.`]);
  });
});

describe("svgDataUrl", () => {
  it("encodes the SVG so that # and quotes survive", () => {
    const svg = drawing('<rect fill="url(#g)"/>');
    expect(decodeURIComponent(svgDataUrl(svg).replace("data:image/svg+xml;charset=utf-8,", ""))).toBe(svg);
    expect(svgDataUrl(svg)).not.toContain("#");
  });
});
