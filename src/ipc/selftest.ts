/** The debug-only self-test commands (src-tauri/src/selftest.rs); a release backend has none of them. */
import { invoke } from "@tauri-apps/api/core";

export interface SelftestMode {
  mode: string;
  /** The canary HTTP server's base URL, such as `http://127.0.0.1:41234`. */
  canary: string;
}

/** What `FEYNMAN_SELFTEST` and `FEYNMAN_SELFTEST_CANARY` asked for, or null when the app runs normally. */
export function selftestMode(): Promise<SelftestMode | null> {
  return invoke("selftest_mode");
}

/** Prints the report for the harness and exits the app. */
export function selftestReport(report: unknown): Promise<void> {
  return invoke("selftest_report", { report });
}
