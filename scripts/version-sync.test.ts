// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import packageLock from "../package-lock.json";
import packageJson from "../package.json";
import tauriConfig from "../src-tauri/tauri.conf.json";

const majorMinor = (version: string) => version.split(".").slice(0, 2).join(".");

describe("app version", () => {
  it("is the same in package.json and tauri.conf.json", () => {
    expect(tauriConfig.version).toBe(packageJson.version);
  });
});

describe("tauri version", () => {
  // `tauri build` refuses to run when these differ.
  it("has the same major.minor in the tauri crate and @tauri-apps/api", () => {
    const cargoLock = readFileSync(join(import.meta.dirname, "..", "src-tauri/Cargo.lock"), "utf8");
    const crate = /^name = "tauri"\nversion = "([^"]+)"$/m.exec(cargoLock)?.[1] ?? "not found";
    const api = packageLock.packages["node_modules/@tauri-apps/api"].version;

    expect(
      majorMinor(crate),
      `tauri crate ${crate} (src-tauri/Cargo.lock) and @tauri-apps/api ${api} (package-lock.json) must share a major.minor`,
    ).toBe(majorMinor(api));
  });
});
