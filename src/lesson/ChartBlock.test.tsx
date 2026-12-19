import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Chart } from "./chart";
import { ChartBlock } from "./ChartBlock";

const bars: Chart = {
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
        { x: "Human", y: 44 },
      ],
    },
  ],
  source: "Encyclopaedia figures",
};

const lines: Chart = {
  type: "line",
  title: "Temperature through the day",
  xLabel: "Hour",
  yLabel: "°C",
  series: [
    { name: "Desert", points: ["6", "12", "18"].map((x, i) => ({ x, y: [10, 40, 25][i] ?? 0 })) },
    { name: "Coast", points: ["6", "12", "18"].map((x, i) => ({ x, y: [15, 22, 19][i] ?? 0 })) },
  ],
  source: "Illustrative values",
};

function draw(chart: Chart, caption = "What to notice.") {
  const { container } = render(<ChartBlock chart={chart} caption={caption} />);
  return container;
}

describe("ChartBlock", () => {
  it("draws one bar per value, names the chart for screen readers, and shows the caption and source", () => {
    const container = draw(bars);
    expect(container.querySelectorAll("svg path")).toHaveLength(3);
    expect(screen.getByRole("img", { name: "Top speeds. What to notice." })).toBeInTheDocument();
    expect(screen.getByText("What to notice.")).toBeInTheDocument();
    expect(screen.getByText("Source: Encyclopaedia figures")).toBeInTheDocument();
  });

  it("labels the axes and starts a bar chart's scale at zero", () => {
    const container = draw(bars);
    const axis = Array.from(container.querySelectorAll(".chart-axis"), (node) => node.textContent);
    expect(axis).toEqual(expect.arrayContaining(["0", "120", "Cheetah", "Horse", "Human", "Animal", "Speed (km/h)"]));
  });

  it("shows a value's tooltip while the pointer is over its bar", () => {
    const container = draw(bars);
    const [cheetah] = container.querySelectorAll("svg path");
    fireEvent.pointerEnter(cheetah as Element);
    expect(screen.getByRole("status")).toHaveTextContent("CheetahSpeed: 110");
    fireEvent.pointerLeave(cheetah as Element);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("has no legend for one series, and a legend plus end labels for two lines", () => {
    draw(bars);
    expect(screen.queryByRole("list", { name: "Series" })).not.toBeInTheDocument();

    const container = draw(lines);
    const legend = screen.getByRole("list", { name: "Series" });
    expect(
      within(legend)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["Desert", "Coast"]);
    const ends = Array.from(container.querySelectorAll(".chart-label"), (node) => node.textContent);
    expect(ends).toEqual(["Desert", "Coast"]);
    expect(container.querySelectorAll("polyline")).toHaveLength(2);
  });

  it("spaces a line over years by value, and prints years without grouping", () => {
    const container = draw({
      ...lines,
      series: [
        {
          name: "People",
          points: ["1800", "1900", "1950", "2000"].map((x, i) => ({ x, y: i })),
        },
      ],
    });
    const cx = Array.from(container.querySelectorAll("circle"), (c) => Number(c.getAttribute("cx")));
    // 1800→1900 is twice as wide as 1900→1950.
    expect(((cx[1] ?? 0) - (cx[0] ?? 0)) / ((cx[2] ?? 0) - (cx[1] ?? 0))).toBeCloseTo(2, 5);
    const axis = Array.from(container.querySelectorAll(".chart-axis"), (node) => node.textContent);
    expect(axis).toEqual(expect.arrayContaining(["1800", "1900", "2000"]));
    expect(axis).not.toContain("1,800");
  });

  it("gives every number in a table", () => {
    const container = draw(lines);
    // Inside a closed <details>: present, though not exposed until it is opened.
    const rows = Array.from(container.querySelectorAll("table tr"), (row) =>
      Array.from(row.querySelectorAll("th, td"), (cell) => cell.textContent),
    );
    expect(rows).toEqual([
      ["Hour", "Desert", "Coast"],
      ["6", "10", "15"],
      ["12", "40", "22"],
      ["18", "25", "19"],
    ]);
  });

  it("places scatter points on a numeric x axis", () => {
    const container = draw({
      ...bars,
      type: "scatter",
      xLabel: "Mass (kg)",
      series: [
        {
          name: "Animals",
          points: [
            { x: "50", y: 110 },
            { x: "500", y: 88 },
          ],
        },
      ],
    });
    const circles = Array.from(container.querySelectorAll("circle"), (c) => Number(c.getAttribute("cx")));
    expect(circles).toHaveLength(2);
    expect(circles[1]).toBeGreaterThan(circles[0] ?? Infinity);
    fireEvent.pointerEnter(container.querySelectorAll("circle")[1] as Element);
    expect(screen.getByRole("status")).toHaveTextContent("Mass (kg): 500");
  });
});
