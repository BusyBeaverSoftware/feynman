/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { labSandbox } from "./scripts/vite-plugin-lab-sandbox.ts";
import { labRuntimes } from "./scripts/vite-plugin-runtimes.ts";

// Tauri expects a fixed dev-server port and must not have the screen cleared under its own logs.
// https://v2.tauri.app/start/frontend/vite/
const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
  plugins: [react(), labSandbox(), labRuntimes()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    ws: host ? { protocol: "ws", host, port: 1421 } : undefined,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  // Prefixes, not globs: a trailing `*` would match no variable, and `TAURI_ENV_DEBUG` (main.tsx) would be undefined.
  envPrefix: ["VITE_", "TAURI_ENV_"],
  build: {
    target: "safari16",
    minify: process.env.TAURI_ENV_DEBUG ? false : "oxc",
    sourcemap: !!process.env.TAURI_ENV_DEBUG,
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test-setup.ts"],
    include: ["src/**/*.test.{ts,tsx}", "scripts/**/*.test.ts"],
    // Graders must have every branch tested (spec: Tooling » Test strategy).
    coverage: {
      provider: "v8",
      include: ["src/activities/**/grade.ts"],
      thresholds: { branches: 100 },
      reporter: ["text"],
    },
  },
});
