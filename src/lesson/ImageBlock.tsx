// An image the lesson asked for: the picture with its credit once it is found, else a placeholder or the reason there is none.
import { useEffect, useState } from "react";
import { readMedia } from "../ipc/media";
import type { Media } from "../ipc/types";
import type { Block } from "./schema";

interface ImageBlockProps {
  block: Extract<Block, { kind: "image" }>;
  /** The row for this block; undefined until the backend has made one. */
  media?: Media;
  onRetry: (media: Media) => void;
}

/** A blob URL for the bytes of a `ready` row, revoked when the row changes or the block unmounts. */
function useImageUrl(media: Media | undefined): { url?: string; failed: boolean } {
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

export function ImageBlock({ block, media, onRetry }: ImageBlockProps) {
  const { alt } = block.request;
  const { url, failed } = useImageUrl(media);
  const credit =
    media?.source === "imagegen"
      ? "AI-generated illustration"
      : [media?.attribution, media?.license]
          .filter((part) => part !== undefined && part !== null && part !== "")
          .join(" · ");

  if (media?.status === "ready" && !failed) {
    if (url === undefined) return <div className="image-placeholder" role="status" aria-busy="true" />;
    return (
      <figure>
        <img src={url} alt={alt} />
        {credit !== "" && <figcaption>{credit}</figcaption>}
      </figure>
    );
  }
  if (media === undefined || media.status === "pending") {
    return (
      <div className="image-placeholder" aria-busy="true">
        Finding an image…
      </div>
    );
  }
  const noMatch = media.status === "failed" && media.failure === "no_match";
  return (
    <figure>
      <figcaption>{alt}</figcaption>
      <p>{noMatch ? "No suitable licensed image found" : "Couldn't load the image"}</p>
      {!noMatch && (
        <button
          type="button"
          onClick={() => {
            onRetry(media);
          }}
        >
          Retry
        </button>
      )}
    </figure>
  );
}
