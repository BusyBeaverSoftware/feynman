// A blob URL for the bytes of a stored media row.
import { useEffect, useState } from "react";
import { readMedia } from "../ipc/media";
import type { Media } from "../ipc/types";

/** A blob URL for the bytes of a `ready` row, revoked when the row changes or the block unmounts. */
export function useMediaUrl(media: Media | undefined): { url?: string; failed: boolean } {
  const [loaded, setLoaded] = useState<{ id: string; url?: string; failed: boolean }>();
  const id = media?.status === "ready" ? media.id : undefined;
  const mime = media?.mime ?? undefined;

  useEffect(() => {
    if (id === undefined) return;
    let ignore = false; // StrictMode runs this twice, and a row can change while its bytes load
    let url: string | undefined;
    readMedia(id)
      .then((bytes) => {
        if (ignore) return;
        url = URL.createObjectURL(new Blob([bytes], mime === undefined ? undefined : { type: mime }));
        setLoaded({ id, url, failed: false });
      })
      .catch((error: unknown) => {
        console.error("read_media failed", error);
        if (!ignore) setLoaded({ id, failed: true });
      });
    return () => {
      ignore = true;
      if (url !== undefined) URL.revokeObjectURL(url);
    };
  }, [id, mime]);

  return loaded?.id === id ? { url: loaded?.url, failed: loaded?.failed ?? false } : { failed: false };
}
