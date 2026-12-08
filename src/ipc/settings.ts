/** The typed settings commands (src-tauri/src/settings.rs). */
import { invoke } from "@tauri-apps/api/core";

export type Theme = "system" | "light" | "dark";

export interface AppSettings {
  "models.planner": string;
  "models.writer": string;
  "models.grader": string;
  "cost.confirmAboveUsd": number;
  "cost.monthlyWarnUsd": number;
  /** Empty means no image model is configured. */
  "media.imageModel": string;
  "media.videoEnabled": boolean;
  "tts.voice": string;
  "tts.autoNarrate": boolean;
  "ui.theme": Theme;
}

/** Every setting, with the default for any that was never changed. */
export function getSettings(): Promise<AppSettings> {
  return invoke("get_settings");
}

/** The backend rejects an unknown key or an unacceptable value, and then stores nothing. */
export function updateSetting<K extends keyof AppSettings>(key: K, value: AppSettings[K]): Promise<void> {
  return invoke("update_setting", { key, value });
}
