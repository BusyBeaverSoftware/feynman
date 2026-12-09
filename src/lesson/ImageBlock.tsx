// An image the lesson asked for: the picture with its credit once it is found, else a placeholder or the reason there is none.
import type { Media } from "../ipc/types";
import type { Block } from "./schema";
import { useMediaUrl } from "./useMediaUrl";

interface ImageBlockProps {
  block: Extract<Block, { kind: "image" }>;
  /** The row for this block; undefined until the backend has made one. */
  media?: Media;
  onRetry: (media: Media) => void;
}

export function ImageBlock({ block, media, onRetry }: ImageBlockProps) {
  const { alt } = block.request;
  const { url, failed } = useMediaUrl(media);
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
