import { invoke } from "@tauri-apps/api/core";
import { listen, type EventCallback } from "@tauri-apps/api/event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { REMEDIAL_LEVEL } from "../depth/levels";
import { defaultSandboxFactory } from "../labs/iframe";
import tooMany from "../lesson/fixtures/lesson.d2.too-many-activities.json";
import lesson from "../lesson/fixtures/lesson.d2.json";
import * as validate from "../lesson/validate";
import {
  cancelGeneration,
  generateLesson,
  generateRemedialLesson,
  installLessonValidator,
  onProgress,
  onQuickText,
  startGeneration,
} from "./gen";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

/** Delivers an event to the handler of the last `listen` call. */
function emit(payload: unknown) {
  const handler = vi.mocked(listen).mock.lastCall?.[1] as EventCallback<unknown>;
  handler({ event: "", id: 0, payload });
}

describe("generation IPC", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(invoke).mockResolvedValue(undefined);
  });

  it("starts a generation with the query and depth", async () => {
    vi.mocked(invoke).mockResolvedValue("course-id");

    await expect(startGeneration("how does TCP work", 3)).resolves.toBe("course-id");

    expect(invoke).toHaveBeenCalledWith("start_generation", { query: "how does TCP work", depth: 3 });
  });

  it("asks for a lesson and cancels a course's generation by id", async () => {
    await generateLesson("l1");
    await cancelGeneration("c1");

    expect(invoke).toHaveBeenCalledWith("generate_lesson", { lessonId: "l1" });
    expect(invoke).toHaveBeenCalledWith("cancel_generation", { courseId: "c1" });
  });

  it("asks for a remedial lesson with the course, the lesson after which it goes and the objectives", async () => {
    vi.mocked(invoke).mockResolvedValue("remedial-id");

    await expect(generateRemedialLesson("c1", "l1", ["a", "b"])).resolves.toBe("remedial-id");

    expect(invoke).toHaveBeenCalledWith("generate_remedial_lesson", {
      courseId: "c1",
      lessonId: "l1",
      objectiveKeys: ["a", "b"],
    });
  });

  it("passes the payload of each progress event to the callback", async () => {
    const callback = vi.fn();
    const progress = { courseId: "c", lessonId: "l", phase: "writing", pct: 10, message: "Writing the lesson" };

    await onProgress(callback);
    emit(progress);

    expect(listen).toHaveBeenCalledWith("gen://progress", expect.any(Function));
    expect(callback).toHaveBeenCalledWith(progress);
  });

  it("passes each quick-text event's payload to the callback", async () => {
    const callback = vi.fn();
    const text = { courseId: "c", text: "Light has" };

    await onQuickText(callback);
    emit(text);

    expect(listen).toHaveBeenCalledWith("gen://quick-text", expect.any(Function));
    expect(callback).toHaveBeenCalledWith(text);
  });

  it.each([
    ["an acceptable", lesson],
    ["an unacceptable", tooMany],
  ])("answers a validate request for %s lesson with validateLesson()", async (_, candidate) => {
    await installLessonValidator();
    emit({ requestId: "r1", depth: 2, lesson: candidate });

    expect(listen).toHaveBeenCalledWith("gen://validate", expect.any(Function));
    await vi.waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("validate_lesson_result", {
        requestId: "r1",
        result: validate.validateLesson(candidate, 2),
      });
    });
  });

  it("answers with what validateLessonWithRuntime() finds, running code in the lab sandbox", async () => {
    const result = { errors: [{ path: "/blocks/0", message: "it threw" }], warnings: [] };
    const withRuntime = vi.spyOn(validate, "validateLessonWithRuntime").mockResolvedValue(result);

    await installLessonValidator();
    emit({ requestId: "r1", depth: 2, lesson });

    await vi.waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("validate_lesson_result", { requestId: "r1", result });
    });
    expect(withRuntime).toHaveBeenCalledWith(lesson, 2, { createSandbox: defaultSandboxFactory }, undefined);
    withRuntime.mockRestore();
  });

  it("validates a remedial request as depth 3 with the remedial limits, and any other with its depth", async () => {
    const withRuntime = vi.spyOn(validate, "validateLessonWithRuntime").mockResolvedValue({ errors: [], warnings: [] });
    const env = { createSandbox: defaultSandboxFactory };

    await installLessonValidator();
    emit({ requestId: "r1", depth: 4, profile: "remedial", lesson });
    emit({ requestId: "r2", depth: 4, lesson });

    await vi.waitFor(() => {
      expect(withRuntime).toHaveBeenCalledTimes(2);
    });
    expect(withRuntime).toHaveBeenNthCalledWith(1, lesson, 3, env, REMEDIAL_LEVEL);
    expect(withRuntime).toHaveBeenNthCalledWith(2, lesson, 4, env, undefined);
    withRuntime.mockRestore();
  });

  it("logs an answer the backend no longer waits for", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.mocked(invoke).mockRejectedValue("no validation is waiting for request r1");

    await installLessonValidator();
    emit({ requestId: "r1", depth: 2, lesson });

    await vi.waitFor(() => {
      expect(log).toHaveBeenCalled();
    });
    log.mockRestore();
  });
});
