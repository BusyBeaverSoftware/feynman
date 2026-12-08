import { invoke } from "@tauri-apps/api/core";
import { describe, expect, it, vi } from "vitest";
import { getSettings, updateSetting } from "./settings";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

describe("settings IPC", () => {
  it("calls the backend commands by name with their arguments", async () => {
    await getSettings();
    await updateSetting("cost.monthlyWarnUsd", 40);

    expect(vi.mocked(invoke).mock.calls).toEqual([
      ["get_settings"],
      ["update_setting", { key: "cost.monthlyWarnUsd", value: 40 }],
    ]);
  });
});
