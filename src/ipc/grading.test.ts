import { invoke } from "@tauri-apps/api/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { aiGradeRequestSchema } from "../activities/core/aiGrade";
import type { AiGradeRequest } from "../activities/core/types";
import { aiGrade, createGradeContext } from "./grading";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const request: AiGradeRequest = {
  activityType: "short_answer",
  prompt: "Which organelle produces most ATP?",
  rubric: [{ key: "equivalent", criterion: "Means the same.", points: 1 }],
  referenceAnswer: "mitochondrion",
  learnerAnswer: "the mitochondrial organelle",
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("grading IPC", () => {
  it("calls the backend command by name with the request", async () => {
    await aiGrade(aiGradeRequestSchema.parse(request));

    expect(vi.mocked(invoke).mock.calls).toEqual([["grade_with_ai", { request }]]);
  });

  it("gives graders the command, a lab host and the current connection state", () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const context = createGradeContext();

    expect(context).toMatchObject({ aiGrade });
    expect(context.online).toBe(true);
    online.mockReturnValue(false);
    expect(context.online).toBe(false);
    expect(document.querySelector("iframe")).toBeNull();
    context.labs.dispose();
  });
});
