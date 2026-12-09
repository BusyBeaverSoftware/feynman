import { invoke } from "@tauri-apps/api/core";
import { describe, expect, it, vi } from "vitest";
import { estimateCost, monthToDateSpend } from "./cost";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

describe("cost IPC", () => {
  it("calls the backend commands by name with their arguments", async () => {
    await estimateCost(4);
    await monthToDateSpend();

    expect(vi.mocked(invoke).mock.calls).toEqual([["estimate_cost", { depth: 4 }], ["month_to_date_spend"]]);
  });
});
