// The `chart` block's data (spec: Platform & Stack » Media pipeline, Charts): what the model writes, the rules the
// schema cannot express, and the scales the view draws with. Kept free of React so the generator can import it.
import { z } from "zod";

export const CHART_TYPES = ["bar", "line", "scatter"] as const;
export type ChartType = (typeof CHART_TYPES)[number];

/** Lines and bars stay readable, and their colours CVD-safe as neighbours, up to 4 series; scatter up to 3. */
export const MAX_SERIES: Record<ChartType, number> = { bar: 4, line: 4, scatter: 3 };
export const MIN_POINTS = 2;
export const MAX_POINTS = 40;

const pointSchema = z.object({
  /** A category for bar and line charts; a number, written as text, for scatter charts. */
  x: z.string(),
  y: z.number(),
});

const seriesSchema = z.object({ name: z.string(), points: z.array(pointSchema) });

const chartFields = z.object({
  type: z.enum(CHART_TYPES),
  title: z.string(),
  xLabel: z.string(),
  yLabel: z.string(),
  series: z.array(seriesSchema),
  /** Where the numbers come from, or "Illustrative values" when they are made up to show a shape. */
  source: z.string(),
});

export type Chart = z.infer<typeof chartFields>;

/** The rules a chart's JSON Schema cannot state. Paths are relative to the chart. */
export function chartIssues(chart: Chart): { path: (string | number)[]; message: string }[] {
  const issues: { path: (string | number)[]; message: string }[] = [];
  const max = MAX_SERIES[chart.type];
  if (chart.series.length < 1 || chart.series.length > max) {
    issues.push({ path: ["series"], message: `A ${chart.type} chart has 1 to ${String(max)} series.` });
  }
  const names = new Set<string>();
  chart.series.forEach((series, i) => {
    if (names.has(series.name)) issues.push({ path: ["series", i, "name"], message: "Two series have the same name." });
    names.add(series.name);
    if (series.points.length < MIN_POINTS || series.points.length > MAX_POINTS) {
      issues.push({
        path: ["series", i, "points"],
        message: `A series has ${String(MIN_POINTS)} to ${String(MAX_POINTS)} points.`,
      });
    }
    series.points.forEach((point, j) => {
      if (!Number.isFinite(point.y)) {
        issues.push({ path: ["series", i, "points", j, "y"], message: "y must be a finite number." });
      }
      if (chart.type === "scatter" && !Number.isFinite(Number(point.x.trim() === "" ? NaN : point.x))) {
        issues.push({ path: ["series", i, "points", j, "x"], message: "A scatter chart's x must be a number." });
      }
    });
  });
  // Bars and lines share one category axis: every series lists the same categories in the same order.
  if (chart.type !== "scatter" && chart.series.length > 1) {
    const first = chart.series[0]?.points.map((point) => point.x).join("\u0000");
    chart.series.forEach((series, i) => {
      if (i > 0 && series.points.map((point) => point.x).join("\u0000") !== first) {
        issues.push({
          path: ["series", i, "points"],
          message: "Every series lists the same x categories, in the same order, as the first.",
        });
      }
    });
  }
  return issues;
}

export const chartSchema = chartFields.superRefine((chart, ctx) => {
  for (const issue of chartIssues(chart)) ctx.addIssue({ code: z.ZodIssueCode.custom, ...issue });
});

/** "Nice" tick values covering [min, max]: steps of 1, 2 or 5 times a power of ten, about `count` of them. */
export function niceTicks(min: number, max: number, count = 5): number[] {
  if (min === max) {
    const pad = min === 0 ? 1 : Math.abs(min) * 0.1;
    return niceTicks(min - pad, max + pad, count);
  }
  const raw = (max - min) / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  // The step nearest the raw one, as d3 picks it: thresholds at the geometric means of 1, 2, 5 and 10.
  const error = raw / power;
  const step = power * (error >= Math.sqrt(50) ? 10 : error >= Math.sqrt(10) ? 5 : error >= Math.sqrt(2) ? 2 : 1);
  const start = Math.floor(min / step) * step;
  const ticks: number[] = [];
  // Rounded to the step's decimals, so 0.30000000000000004 prints as 0.3.
  const decimals = Math.max(0, -Math.floor(Math.log10(step)));
  for (let value = start; value <= max + step / 2; value += step) ticks.push(Number(value.toFixed(decimals)));
  const last = ticks[ticks.length - 1] ?? start;
  if (last < max) ticks.push(Number((last + step).toFixed(decimals)));
  return ticks;
}

/** A tick or value as people write it: 1,200 and 0.25, at most 3 decimals. */
export function formatNumber(value: number): string {
  return value.toLocaleString("en", { maximumFractionDigits: 3 });
}
