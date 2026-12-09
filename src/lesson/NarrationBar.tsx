// The narration controls, sticky at the bottom of the reader (spec: Product Type » Screens and navigation).
import { useEffect, useState } from "react";
import { narrateLesson, retryMedia } from "../ipc/media";
import { getSettings } from "../ipc/settings";
import { en } from "../strings/en";
import type { Narration } from "./useNarration";

const t = en.narration;

interface NarrationBarProps {
  lessonId: string;
  narration: Narration;
}

export function NarrationBar({ lessonId, narration }: NarrationBarProps) {
  const { rows, playing, activeBlockIndex, position, waiting, playFailed, toggle } = narration;
  // Unknown until the settings load, which keeps Generate from flashing up for a lesson that is generating itself.
  const [autoNarrate, setAutoNarrate] = useState(true);
  const [requested, setRequested] = useState(false);
  const [actionFailed, setActionFailed] = useState(false);

  useEffect(() => {
    let ignore = false;
    getSettings()
      .then((settings) => {
        if (!ignore) setAutoNarrate(settings["tts.autoNarrate"]);
      })
      .catch((error: unknown) => {
        console.error("get_settings failed", error);
      });
    return () => {
      ignore = true;
    };
  }, []);

  if (rows.length === 0) return null;

  const failed = rows.filter((row) => row.status === "failed");
  const pending = rows.filter((row) => row.status === "pending");
  const playable = rows.some((row) => row.status !== "failed");
  const reading = (playing || activeBlockIndex !== undefined) && rows.at(position)?.status === "ready";

  let status = "";
  if (playFailed || actionFailed) status = t.playFailed;
  else if (reading) status = t.reading(position + 1, rows.length);
  else if (waiting || (pending.length > 0 && (autoNarrate || requested))) status = t.preparing;
  else if (failed.length > 0) status = t.failed(failed.length);

  function run(action: () => Promise<unknown>) {
    setActionFailed(false);
    action().catch((error: unknown) => {
      console.error("narration action failed", error);
      setActionFailed(true);
    });
  }

  return (
    <section className="narration-bar" aria-label={t.label}>
      <button type="button" disabled={!playable} onClick={toggle}>
        {playing ? t.pause : t.play}
      </button>
      <p role="status">{status}</p>
      {pending.length > 0 && !autoNarrate && !requested && (
        <button
          type="button"
          onClick={() => {
            setRequested(true);
            run(() => narrateLesson(lessonId));
          }}
        >
          {t.generate}
        </button>
      )}
      {failed.length > 0 && (
        <button
          type="button"
          onClick={() => {
            run(() => Promise.all(failed.map((row) => retryMedia(row.id))));
          }}
        >
          {t.retry}
        </button>
      )}
    </section>
  );
}
