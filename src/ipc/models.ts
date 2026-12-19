import { invoke } from "@tauri-apps/api/core";

/** Whose models to list (src-tauri/src/models.rs): Claude, or image generation. */
export type ModelProvider = "anthropic" | "imagegen";

export interface ModelOption {
  /** What is stored in the setting. */
  id: string;
  /** What the picker shows. */
  label: string;
}

/** The models the provider's key can use, newest first; null when that key is not stored. */
export function listModels(provider: ModelProvider): Promise<ModelOption[] | null> {
  return invoke("list_models", { provider });
}
