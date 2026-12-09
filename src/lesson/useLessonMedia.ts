// A lesson's media rows, kept current from the backend's update events.
import { useEffect, useState } from "react";
import { listLessonMedia, onMediaUpdated } from "../ipc/media";
import type { Media } from "../ipc/types";

/** The rows with `changed` put in place of the one with its id, or added after them. */
function upsert(rows: Media[], changed: Media): Media[] {
  return rows.some(({ id }) => id === changed.id)
    ? rows.map((row) => (row.id === changed.id ? changed : row))
    : [...rows, changed];
}

/** The lesson's media rows, in block order. Empty while loading, or when there is no lesson yet. */
export function useLessonMedia(lessonId: string | undefined): Media[] {
  const [media, setMedia] = useState<Media[]>([]);

  useEffect(() => {
    if (lessonId === undefined) return;
    let ignore = false; // StrictMode runs this twice: the first run's results are dropped
    let unlisten: (() => void) | undefined;
    const seen = new Map<string, Media>(); // the rows that events reported while the list was loading
    let loaded = false;

    // Subscribe before loading, so that no event falls between the two.
    onMediaUpdated((changed) => {
      if (ignore || changed.lessonId !== lessonId) return;
      if (!loaded) seen.set(changed.id, changed);
      setMedia((rows) => upsert(rows, changed));
    })
      .then((stop) => {
        if (ignore) stop();
        else unlisten = stop;
        return listLessonMedia(lessonId);
      })
      .then((rows) => {
        if (ignore) return;
        loaded = true;
        // An event is later than the list it raced with, so its row wins.
        setMedia(
          rows
            .map((row) => seen.get(row.id) ?? row)
            .concat([...seen.values()].filter((row) => !rows.some(({ id }) => id === row.id))),
        );
      })
      .catch((error: unknown) => {
        // Narration is optional: the lesson reads the same without it.
        console.error("loading the lesson's media failed", error);
      });

    return () => {
      ignore = true;
      unlisten?.();
    };
  }, [lessonId]);

  return media;
}
