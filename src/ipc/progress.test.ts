import { invoke } from "@tauri-apps/api/core";
import { describe, expect, it, vi } from "vitest";
import * as progress from "./progress";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

describe("progress IPC", () => {
  it("calls the backend command by name", async () => {
    await progress.getProgress();
    expect(vi.mocked(invoke).mock.calls).toEqual([["get_progress"]]);
  });
});
