import { describe, expect, it } from "vitest";
import { animationIssues, MAX_ANIMATION_LENGTH, MAX_STEPS, withoutMotion } from "./animation";

const svg = (body = "", viewBox = "0 0 100 100") =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">${body}</svg>`;
const moving = svg(
  '<rect width="10" height="10"><animate attributeName="x" from="0" to="50" dur="2s" fill="freeze"/></rect>',
);
const step = (drawing = moving) => ({ svg: drawing, narration: "Something happens." });
const paths = (steps: { svg: string; narration: string }[]) =>
  animationIssues(steps).map((issue) => issue.path.join("/"));

describe("animationIssues", () => {
  it("accepts steps that move, in one frame size", () => {
    expect(animationIssues([step(), step(svg("<circle r='3'/>"))])).toEqual([]);
  });

  it("needs 2 to 8 steps", () => {
    expect(animationIssues([step()])[0]?.message).toBe("An animation has 2 to 8 steps.");
    expect(paths(Array.from({ length: MAX_STEPS + 1 }, () => step()))).toEqual([""]);
  });

  it("caps the steps' SVG in total", () => {
    const big = svg(`<desc>${"x".repeat(MAX_ANIMATION_LENGTH / 2)}</desc>`);
    expect(animationIssues([step(big), step(big)])[0]?.message).toMatch(/^The steps' SVG is \d+ characters/);
  });

  it("reports a step's SVG problems at that step", () => {
    expect(paths([step(), step(svg("<script/>"))])).toEqual(["1/svg"]);
  });

  it("needs every step in the first step's viewBox", () => {
    expect(animationIssues([step(), step(svg("", "0 0 200 100"))])).toEqual([
      { path: [1, "svg"], message: "Every step uses the same viewBox as the first." },
    ]);
  });
});

describe("withoutMotion", () => {
  it("removes the SMIL and keeps the drawing", () => {
    const still = withoutMotion(
      svg('<g><animateTransform attributeName="transform"/><set attributeName="x"/></g><rect/>'),
    );
    expect(still).not.toMatch(/animate|<set/);
    expect(still).toContain("<rect");
    expect(withoutMotion(moving)).not.toContain("animate");
  });
});
