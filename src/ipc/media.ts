/** The media commands (src-tauri/src/media/commands.rs) and their update event. */
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { Media } from "./types";

/** A lesson's media rows, in block order. */
export function listLessonMedia(lessonId: string): Promise<Media[]> {
  return invoke("list_lesson_media", { lessonId });
}

/** The file of a `ready` row. The backend rejects any other row. */
export function readMedia(mediaId: string): Promise<ArrayBuffer> {
  return invoke("read_media", { mediaId });
}

/**
 * Opens a file dialog in the backend and copies the chosen file into the course. The webview
 * never sees a path. `null` when the dialog is cancelled.
 */
export function attachProjectFile(activityId: string): Promise<{ mediaId: string; name: string } | null> {
  return invoke("attach_project_file", { activityId });
}

/** The text of a `ready` row, or `null` when it is over 200 KB or not UTF-8. */
export function readMediaText(mediaId: string): Promise<string | null> {
  return invoke("read_media_text", { mediaId });
}

/** Makes the row `pending` again and asks for it to be resolved. */
export function retryMedia(mediaId: string): Promise<void> {
  return invoke("retry_media", { mediaId });
}

/** Queues the lesson's pending narration, which waits for this when auto-narrate is off. */
export function narrateLesson(lessonId: string): Promise<void> {
  return invoke("narrate_lesson", { lessonId });
}

/** Calls back with a row each time the backend reports that it changed. */
export function onMediaUpdated(callback: (media: Media) => void): Promise<UnlistenFn> {
  return listen<Media>("media://updated", (event) => {
    callback(event.payload);
  });
}
