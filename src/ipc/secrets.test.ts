import { invoke } from "@tauri-apps/api/core";
import { describe, expect, it, vi } from "vitest";
import { deleteSecret, hasSecret, setSecret } from "./secrets";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

describe("secrets IPC", () => {
  it("calls the backend commands by name with their arguments", async () => {
    await setSecret("anthropic", "test-value");
    await hasSecret("anthropic");
    await deleteSecret("youtube");

    expect(vi.mocked(invoke).mock.calls).toEqual([
      ["set_secret", { name: "anthropic", value: "test-value" }],
      ["has_secret", { name: "anthropic" }],
      ["delete_secret", { name: "youtube" }],
    ]);
  });
});
