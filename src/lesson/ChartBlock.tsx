// A `chart` block: bar, line or scatter data drawn as SVG, with a hover tooltip, a legend, and the numbers as a table
// (spec: Platform & Stack » Media pipeline, Charts). Colours are the --color-series-* tokens, in fixed order.
import { useState, type ReactNode } from "react";
import { en } from "../strings/en";
import { formatNumber, niceTicks, type Chart } from "./chart";

const t = en.chart;

/** The drawing's coordinate space; the SVG scales to the reader's width. */
const WIDTH = 640;
const HEIGHT = 340;
const MARGIN = { top: 12, right: 16, bottom: 44, left: 60 };
/** Room for the series names at the ends of lines. */
const END_LABELS = 104;

const seriesColour = (index: number) => `var(--color-series-${String(index + 1)})`;

interface Tip {
  /** In the drawing's coordinates. */
  x: number;
  y: number;
  lines: string[];
}

/** A bar whose data end is rounded and whose baseline end is square. */
function barPath(x: number, width: number, from: number, to: number): string {
  const radius = Math.min(4, width / 2, Math.abs(to - from));
  const up = to < from; // SVG y grows downwards: a positive value's bar goes up.
  const end = up ? to + radius : to - radius;
  // Clockwise round the top corners of an upward bar, anticlockwise round the bottom ones of a downward one.
  const arc = up ? 1 : 0;
  return [
    `M${String(x)},${String(from)}`,
    `V${String(end)}`,
    `A${String(radius)},${String(radius)} 0 0 ${String(arc)} ${String(x + radius)},${String(to)}`,
    `H${String(x + width - radius)}`,
    `A${String(radius)},${String(radius)} 0 0 ${String(arc)} ${String(x + width)},${String(end)}`,
    `V${String(from)}`,
    "Z",
  ].join(" ");
}

export function ChartBlock({ chart, caption }: { chart: Chart; caption: string }) {
  const [tip, setTip] = useState<Tip | null>(null);
  const { type, series } = chart;
  const labelEnds = type === "line" && series.length > 1;
  const right = WIDTH - MARGIN.right - (labelEnds ? END_LABELS : 0);
  const bottom = HEIGHT - MARGIN.bottom;
  const left = MARGIN.left;

  const ys = series.flatMap((s) => s.points.map((p) => p.y));
  // Bars start at zero; lines and scatter fit the data.
  const yTicks = niceTicks(
    Math.min(type === "bar" ? 0 : Infinity, ...ys),
    Math.max(type === "bar" ? 0 : -Infinity, ...ys),
  );
  const [yMin, yMax] = [yTicks[0] ?? 0, yTicks[yTicks.length - 1] ?? 1];
  const yAt = (value: number) => bottom - ((value - yMin) / (yMax - yMin || 1)) * (bottom - MARGIN.top);

  const categories = series[0]?.points.map((p) => p.x) ?? [];
  const xs = series.flatMap((s) => s.points.map((p) => (p.x.trim() === "" ? NaN : Number(p.x))));
  // A line over numbers (years, distances) is spaced by value, so 1800→1900 is not drawn as wide as 1960→1970.
  const numericX = type === "scatter" || (type === "line" && xs.every(Number.isFinite));
  // The x scale spans the data exactly, so a line ends at the plot's edge; ticks outside the data are dropped.
  const [xMin, xMax] = numericX ? [Math.min(...xs), Math.max(...xs)] : [0, 1];
  const xTicks = numericX ? niceTicks(xMin, xMax, 6).filter((tick) => tick >= xMin && tick <= xMax) : [];
  // Years read as 1900, not 1,900.
  const yearAxis = numericX && xs.every((x) => Number.isInteger(x) && x >= 1000 && x <= 2999);
  const formatX = (tick: number) => (yearAxis ? String(tick) : formatNumber(tick));
  const band = (right - left) / Math.max(categories.length, 1);
  const xAt = numericX
    ? (x: string) => left + ((Number(x) - xMin) / (xMax - xMin || 1)) * (right - left)
    : (x: string) => left + band * (categories.indexOf(x) + 0.5);
  // Long category axes show every n-th label, so the labels never collide.
  const labelEvery = Math.max(1, Math.ceil(categories.length / Math.floor((right - left) / 56)));

  const marks: ReactNode[] = [];
  if (type === "bar") {
    const group = band * 0.8;
    const width = Math.max(2, group / series.length - 2); // a 2 px gap between neighbouring bars
    series.forEach((s, i) => {
      s.points.forEach((p) => {
        const x = xAt(p.x) - group / 2 + i * (width + 2);
        const tipLines = [p.x, `${s.name}: ${formatNumber(p.y)}`];
        marks.push(
          <path
            key={`${String(i)}-${p.x}`}
            d={barPath(x, width, yAt(0), yAt(p.y))}
            fill={seriesColour(i)}
            onPointerEnter={() => {
              setTip({ x: x + width / 2, y: Math.min(yAt(p.y), yAt(0)), lines: tipLines });
            }}
            onPointerLeave={() => {
              setTip(null);
            }}
          >
            <title>{tipLines.join(": ")}</title>
          </path>,
        );
      });
    });
  } else {
    series.forEach((s, i) => {
      const points = s.points.map((p) => ({ ...p, cx: xAt(p.x), cy: yAt(p.y) }));
      if (type === "line") {
        marks.push(
          <polyline
            key={`line-${String(i)}`}
            points={points.map((p) => `${String(p.cx)},${String(p.cy)}`).join(" ")}
            fill="none"
            stroke={seriesColour(i)}
            strokeWidth={2}
            strokeLinejoin="round"
          />,
        );
      }
      // Markers on scatter always; on lines only while they stay apart.
      if (type === "scatter" || points.length <= 20) {
        points.forEach((p, j) => {
          const tipLines =
            type === "scatter" ? [s.name, `${chart.xLabel}: ${p.x}`, `${chart.yLabel}: ${formatNumber(p.y)}`] : [];
          marks.push(
            <circle
              key={`${String(i)}-${String(j)}`}
              cx={p.cx}
              cy={p.cy}
              r={4}
              fill={seriesColour(i)}
              stroke="var(--color-surface)"
              strokeWidth={2}
              onPointerEnter={
                type === "scatter"
                  ? () => {
                      setTip({ x: p.cx, y: p.cy, lines: tipLines });
                    }
                  : undefined
              }
              onPointerLeave={
                type === "scatter"
                  ? () => {
                      setTip(null);
                    }
                  : undefined
              }
            >
              {type === "scatter" && <title>{tipLines.join(", ")}</title>}
            </circle>,
          );
        });
      }
      if (labelEnds) {
        const last = points[points.length - 1];
        if (last) {
          marks.push(
            <text key={`end-${String(i)}`} className="chart-label" x={last.cx + 8} y={last.cy + 4}>
              {s.name}
            </text>,
          );
        }
      }
    });
  }

  // Lines: a crosshair on the nearest category, with every series' value there.
  const crosshairIndex =
    type === "line" && tip !== null ? categories.findIndex((c) => Math.abs(xAt(c) - tip.x) < 0.5) : -1;
  const lineHover =
    type === "line" ? (
      <rect
        x={left}
        y={MARGIN.top}
        width={right - left}
        height={bottom - MARGIN.top}
        fill="transparent"
        onPointerMove={(event) => {
          const box = event.currentTarget.ownerSVGElement?.getBoundingClientRect();
          if (!box || box.width === 0) return;
          const x = ((event.clientX - box.left) / box.width) * WIDTH;
          // The category whose position is nearest the pointer, on a category or a numeric axis.
          let index = 0;
          categories.forEach((c, i) => {
            if (Math.abs(xAt(c) - x) < Math.abs(xAt(categories[index] ?? c) - x)) index = i;
          });
          const category = categories[index];
          if (category === undefined) return;
          const values = series.map((s) => s.points[index]?.y ?? 0);
          setTip({
            x: xAt(category),
            y: yAt(Math.max(...values)),
            lines: [category, ...series.map((s, i) => `${s.name}: ${formatNumber(values[i] ?? 0)}`)],
          });
        }}
        onPointerLeave={() => {
          setTip(null);
        }}
      />
    ) : null;

  return (
    <figure className="chart">
      <p className="chart-title">{chart.title}</p>
      <svg viewBox={`0 0 ${String(WIDTH)} ${String(HEIGHT)}`} role="img" aria-label={`${chart.title}. ${caption}`}>
        {yTicks.map((tick) => (
          <g key={`y-${String(tick)}`}>
            <line className="chart-grid" x1={left} x2={right} y1={yAt(tick)} y2={yAt(tick)} />
            <text className="chart-axis" x={left - 8} y={yAt(tick) + 4} textAnchor="end">
              {formatNumber(tick)}
            </text>
          </g>
        ))}
        {numericX
          ? xTicks.map((tick) => (
              <text
                key={`x-${String(tick)}`}
                className="chart-axis"
                x={xAt(String(tick))}
                y={bottom + 18}
                textAnchor="middle"
              >
                {formatX(tick)}
              </text>
            ))
          : categories.map((category, i) =>
              i % labelEvery === 0 ? (
                <text
                  key={`x-${category}`}
                  className="chart-axis"
                  x={xAt(category)}
                  y={bottom + 18}
                  textAnchor="middle"
                >
                  {category}
                </text>
              ) : null,
            )}
        <line
          className="chart-baseline"
          x1={left}
          x2={right}
          y1={yAt(type === "bar" ? 0 : yMin)}
          y2={yAt(type === "bar" ? 0 : yMin)}
        />
        <text className="chart-axis" x={(left + right) / 2} y={HEIGHT - 6} textAnchor="middle">
          {chart.xLabel}
        </text>
        <text
          className="chart-axis"
          transform={`translate(14 ${String((MARGIN.top + bottom) / 2)}) rotate(-90)`}
          textAnchor="middle"
        >
          {chart.yLabel}
        </text>
        {crosshairIndex >= 0 && tip && (
          <line className="chart-crosshair" x1={tip.x} x2={tip.x} y1={MARGIN.top} y2={bottom} />
        )}
        {marks}
        {lineHover}
      </svg>
      {tip && (
        <div
          className="chart-tooltip"
          role="status"
          style={{ left: `${String((tip.x / WIDTH) * 100)}%`, top: `${String((tip.y / HEIGHT) * 100)}%` }}
        >
          {tip.lines.map((line, i) => (
            <div key={i}>{i === 0 ? <strong>{line}</strong> : line}</div>
          ))}
        </div>
      )}
      {series.length > 1 && (
        <ul className="chart-legend" aria-label={t.legend}>
          {series.map((s, i) => (
            <li key={s.name}>
              <span className="chart-swatch" style={{ background: seriesColour(i) }} aria-hidden="true" />
              {s.name}
            </li>
          ))}
        </ul>
      )}
      <p className="chart-source">{t.source(chart.source)}</p>
      <details>
        <summary>{t.showNumbers}</summary>
        <table>
          <thead>
            <tr>
              <th scope="col">{chart.xLabel}</th>
              {series.map((s) => (
                <th key={s.name} scope="col">
                  {type === "scatter" ? `${s.name}: ${chart.yLabel}` : s.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {type === "scatter"
              ? series.flatMap((s, i) =>
                  s.points.map((p, j) => (
                    <tr key={`${String(i)}-${String(j)}`}>
                      <th scope="row">{p.x}</th>
                      {series.map((_, k) => (
                        <td key={k}>{k === i ? formatNumber(p.y) : ""}</td>
                      ))}
                    </tr>
                  )),
                )
              : categories.map((category, j) => (
                  <tr key={category}>
                    <th scope="row">{category}</th>
                    {series.map((s) => (
                      <td key={s.name}>{formatNumber(s.points[j]?.y ?? NaN)}</td>
                    ))}
                  </tr>
                ))}
          </tbody>
        </table>
      </details>
      <figcaption>{caption}</figcaption>
    </figure>
  );
}
