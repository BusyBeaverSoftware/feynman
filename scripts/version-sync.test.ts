// @vitest-environment node
import { describe, expect, it } from "vitest";
import packageJson from "../package.json";
import tauriConfig from "../src-tauri/tauri.conf.json";

describe("app version", () => {
  it("is the same in package.json and tauri.conf.json", () => {
    expect(tauriConfig.version).toBe(packageJson.version);
  });
});
