// @vitest-environment node
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// The webview must never hold a key or call Anthropic itself (DEC-08).
const FORBIDDEN = ["api.anthropic.com", "x-api-key", "sk-ant-"];

const root = fileURLToPath(new URL("..", import.meta.url));

describe("front-end bundle", () => {
  let outDir: string;

  beforeAll(async () => {
    outDir = await mkdtemp(path.join(tmpdir(), "feynman-bundle-"));
    // Vitest sets NODE_ENV=test, which would make Vite build something other than what ships.
    vi.stubEnv("NODE_ENV", "production");
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await rm(outDir, { recursive: true, force: true });
  });

  it("holds no API key and no direct call to Anthropic", { timeout: 60_000 }, async () => {
    await build({
      root,
      configFile: path.join(root, "vite.config.ts"),
      logLevel: "silent",
      build: { outDir, emptyOutDir: true },
    });

    const entries = await readdir(outDir, { recursive: true, withFileTypes: true });
    const files = await Promise.all(
      entries
        .filter((entry) => entry.isFile())
        .map(async (entry) => {
          const file = path.join(entry.parentPath, entry.name);
          return { file, text: await readFile(file, "utf8") };
        }),
    );

    // Guards against passing on an empty or wrong build.
    expect(files.some(({ text }) => text.includes("Anthropic API key"))).toBe(true);
    const leaks = files.flatMap(({ file, text }) =>
      FORBIDDEN.filter((needle) => text.includes(needle)).map((needle) => `${file}: ${needle}`),
    );
    expect(leaks).toEqual([]);
  });
});
