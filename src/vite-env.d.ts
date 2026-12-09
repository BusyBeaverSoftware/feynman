/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Set by the Tauri CLI to "true" in debug builds (`envPrefix` in vite.config.ts lets it through). */
  readonly TAURI_ENV_DEBUG?: string;
}
