// One simulation parameter. The keys are handled here, so that every webview moves the slider the same way
// (spec: Scope & Budget » Activity: simulation lab).
import type { KeyboardEvent } from "react";
import type { SimulationLabContent } from "./schema";

type Param = SimulationLabContent["params"][number];

const PAGE_STEPS = 10;
const KEY_STEPS: Partial<Record<string, number>> = {
  ArrowRight: 1,
  ArrowUp: 1,
  ArrowLeft: -1,
  ArrowDown: -1,
  PageUp: PAGE_STEPS,
  PageDown: -PAGE_STEPS,
};

function decimalPlaces(value: number): number {
  const [mantissa = "", exponent = "0"] = String(value).split("e");
  return Math.max(0, (mantissa.split(".")[1]?.length ?? 0) - Number(exponent));
}

/** Where `key` moves a slider that is at `value`, or undefined if it is not a slider key. */
function valueAfterKey({ min, max, step }: Param, value: number, key: string): number | undefined {
  if (key === "Home") return min;
  if (key === "End") return max;
  const steps = KEY_STEPS[key];
  if (steps === undefined) return undefined;
  // Rounding drops float noise (0.1 + 0.2). The value's own places count too, for one that is off the step's grid.
  const places = Math.max(decimalPlaces(step), decimalPlaces(value));
  return Math.min(max, Math.max(min, Number((value + steps * step).toFixed(places))));
}

interface ParamSliderProps {
  param: Param;
  value: number;
  disabled: boolean;
  onChange: (next: number) => void; // only called with a new value
}

export function ParamSlider({ param, value, disabled, onChange }: ParamSliderProps) {
  const { label, min, max, step, unit } = param;
  const shown = unit === undefined ? String(value) : `${String(value)} ${unit}`;

  function change(next: number) {
    if (next !== value) onChange(next);
  }

  function handleKeyDown(event: KeyboardEvent) {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    const next = valueAfterKey(param, value, event.key);
    if (next === undefined) return;
    event.preventDefault(); // or the input would move itself too, and the page could scroll
    change(next);
  }

  return (
    <div style={{ display: "flex", gap: "0.5em", alignItems: "center" }}>
      <label style={{ display: "flex", gap: "0.5em", alignItems: "center" }}>
        {label}
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          aria-valuetext={shown}
          disabled={disabled}
          onKeyDown={handleKeyDown}
          onChange={(event) => {
            change(Number(event.target.value));
          }}
        />
      </label>
      <span>{shown}</span>
    </div>
  );
}
