import { describe, expect, it } from "vitest";
import { chartIssues, chartSchema, formatNumber, niceTicks, type Chart } from "./chart";

const chart = (overrides: Partial<Chart> = {}): Chart => ({
  type: "bar",
  title: "Top speeds",
  xLabel: "Animal",
  yLabel: "Speed (km/h)",
  series: [
    {
      name: "Speed",
      points: [
        { x: "Cheetah", y: 110 },
        { x: "Horse", y: 88 },
      ],
    },
  ],
  source: "Illustrative values",
  ...overrides,
});
const points = (n: number, x = (i: number) => `c${String(i)}`) =>
  Array.from({ length: n }, (_, i) => ({ x: x(i), y: i }));

describe("chartIssues", () => {
  it("accepts a two-point bar chart", () => {
    expect(chartIssues(chart())).toEqual([]);
  });

  it.each([
    ["no series", { series: [] }, ["series"]],
    ["5 bar series", { series: ["a", "b", "c", "d", "e"].map((name) => ({ name, points: points(2) })) }, ["series"]],
    [
      "4 scatter series",
      { type: "scatter" as const, series: ["a", "b", "c", "d"].map((name) => ({ name, points: points(2, String) })) },
      ["series"],
    ],
    ["one point", { series: [{ name: "s", points: points(1) }] }, ["series/0/points"]],
    ["41 points", { series: [{ name: "s", points: points(41) }] }, ["series/0/points"]],
    [
      "two series of one name",
      {
        series: [
          { name: "s", points: points(2) },
          { name: "s", points: points(2) },
        ],
      },
      ["series/1/name"],
    ],
    [
      "series with different categories",
      {
        series: [
          { name: "a", points: points(2) },
          { name: "b", points: points(2, (i) => `d${String(i)}`) },
        ],
      },
      ["series/1/points"],
    ],
    [
      "a scatter x that is not a number",
      { type: "scatter" as const, series: [{ name: "s", points: points(2) }] },
      ["series/0/points/0/x", "series/0/points/1/x"],
    ],
  ])("rejects %s", (_name, overrides, paths) => {
    expect(chartIssues(chart(overrides)).map((issue) => issue.path.join("/"))).toEqual(paths);
  });

  it("lets a line's series share categories, and a scatter's differ", () => {
    const shared = {
      series: [
        { name: "a", points: points(3) },
        { name: "b", points: points(3) },
      ],
    };
    expect(chartIssues(chart({ type: "line", ...shared }))).toEqual([]);
    const scatter = {
      type: "scatter" as const,
      series: [
        { name: "a", points: points(3, String) },
        { name: "b", points: points(2, (i) => String(i + 0.5)) },
      ],
    };
    expect(chartIssues(chart(scatter))).toEqual([]);
  });

  it("reports its issues through the schema, under the chart", () => {
    const parsed = chartSchema.safeParse(chart({ series: [] }));
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((issue) => issue.path)).toEqual([["series"]]);
  });
});

describe("niceTicks", () => {
  it.each([
    [0, 110, [0, 20, 40, 60, 80, 100, 120]],
    [0, 1, [0, 0.2, 0.4, 0.6, 0.8, 1]],
    [-3, 7, [-4, -2, 0, 2, 4, 6, 8]],
    [1990, 2020, [1990, 1995, 2000, 2005, 2010, 2015, 2020]],
  ])("covers %d to %d with round steps", (min, max, ticks) => {
    expect(niceTicks(min, max)).toEqual(ticks);
  });

  it("widens a single value into a range", () => {
    const ticks = niceTicks(5, 5);
    expect(ticks[0]).toBeLessThan(5);
    expect(ticks[ticks.length - 1]).toBeGreaterThan(5);
  });
});

describe("formatNumber", () => {
  it("groups thousands and keeps at most 3 decimals", () => {
    expect(formatNumber(1200)).toBe("1,200");
    expect(formatNumber(0.30000000000000004)).toBe("0.3");
    expect(formatNumber(-2.5)).toBe("-2.5");
  });
});
