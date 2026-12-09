import { invoke } from "@tauri-apps/api/core";
import { listen, type EventCallback } from "@tauri-apps/api/event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  attachProjectFile,
  listLessonMedia,
  narrateLesson,
  onMediaUpdated,
  readMedia,
  readMediaText,
  retryMedia,
} from "./media";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

describe("media IPC", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("calls the backend commands by name with their arguments", async () => {
    await listLessonMedia("lesson");
    await readMedia("media");
    await retryMedia("media");
    await narrateLesson("lesson");
    await attachProjectFile("activity");
    await readMediaText("media");

    expect(vi.mocked(invoke).mock.calls).toEqual([
      ["list_lesson_media", { lessonId: "lesson" }],
      ["read_media", { mediaId: "media" }],
      ["retry_media", { mediaId: "media" }],
      ["narrate_lesson", { lessonId: "lesson" }],
      ["attach_project_file", { activityId: "activity" }],
      ["read_media_text", { mediaId: "media" }],
    ]);
  });

  it("passes the row of each update event to the callback and returns the unlisten function", async () => {
    const unlisten = vi.fn();
    vi.mocked(listen).mockResolvedValue(unlisten);
    const callback = vi.fn();
    const media = { id: "media", status: "ready" };

    await expect(onMediaUpdated(callback)).resolves.toBe(unlisten);
    const handler = vi.mocked(listen).mock.lastCall?.[1] as EventCallback<unknown>;
    handler({ event: "media://updated", id: 0, payload: media });

    expect(listen).toHaveBeenCalledWith("media://updated", expect.any(Function));
    expect(callback).toHaveBeenCalledWith(media);
  });
});
