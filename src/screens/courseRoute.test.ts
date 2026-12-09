import { describe, expect, it } from "vitest";
import { courseRoute } from "./courseRoute";

describe("courseRoute", () => {
  it("sends a depth-1 course to its answer", () => {
    expect(courseRoute("c1", 1)).toBe("/answer/c1");
  });

  it.each([2, 3, 4, 5] as const)("sends a depth-%i course to the course reader", (depth) => {
    expect(courseRoute("c1", depth)).toBe("/course/c1");
  });
});
