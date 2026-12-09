/** The cost commands (src-tauri/src/cost.rs). */
import { invoke } from "@tauri-apps/api/core";

/** The expected USD cost of a generation of this depth (1 to 5) with the configured models. */
export function estimateCost(depth: number): Promise<number> {
  return invoke("estimate_cost", { depth });
}

/** USD spent in the current UTC calendar month. */
export function monthToDateSpend(): Promise<number> {
  return invoke("month_to_date_spend");
}
