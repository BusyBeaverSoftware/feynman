/** The Progress screen's command (src-tauri/src/db/commands.rs). */
import { invoke } from "@tauri-apps/api/core";
import type { Progress } from "./types";

export function getProgress(): Promise<Progress> {
  return invoke("get_progress");
}
