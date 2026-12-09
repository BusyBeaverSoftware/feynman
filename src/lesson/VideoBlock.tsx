// A video the lesson asked for: a youtube-nocookie embed that never autoplays, the stored thumbnail and title
// when offline, or Retry when the search failed. A video is supplementary, so with none found the block is empty.
import type { Media } from "../ipc/types";
import type { Block } from "./schema";
import { useMediaUrl } from "./useMediaUrl";
import { useOnline } from "./useOnline";

interface VideoBlockProps {
  block: Extract<Block, { kind: "video" }>;
  /** The row for this block; undefined for a lesson from before videos, or while videos are off. */
  media?: Media;
  onRetry: (media: Media) => void;
}

/** The only embed the app's navigation guard allows (src-tauri/src/nav_guard.rs). */
const EMBED_URL = /^https:\/\/www\.youtube-nocookie\.com\/embed\/[A-Za-z0-9_-]{11}$/;

function Offline({ media }: { media: Media }) {
  const { url } = useMediaUrl(media);
  return (
    <figure className="video-offline">
      {url === undefined ? <div className="image-placeholder" aria-busy="true" /> : <img src={url} alt="" />}
      <figcaption>
        {media.title}
        <br />
        Available when online
      </figcaption>
    </figure>
  );
}

export function VideoBlock({ block, media, onRetry }: VideoBlockProps) {
  const online = useOnline();

  if (media === undefined || (media.status === "failed" && media.failure === "no_match")) return null;
  if (media.status === "pending") {
    return (
      <div className="image-placeholder" aria-busy="true">
        Finding a video…
      </div>
    );
  }
  if (media.status === "ready") {
    if (!online) return <Offline media={media} />;
    const { remoteUrl, title, attribution } = media;
    if (remoteUrl !== null && EMBED_URL.test(remoteUrl)) {
      return (
        <figure>
          <div className="video-frame">
            {/* No `autoplay` in `allow` and none in the URL: the learner presses play. */}
            <iframe
              src={remoteUrl}
              title={title ?? block.request.why}
              allow="encrypted-media; picture-in-picture; fullscreen"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
              loading="lazy"
            />
          </div>
          <figcaption>{[title, attribution].filter((part) => part !== null && part !== "").join(" · ")}</figcaption>
        </figure>
      );
    }
  }
  return (
    <figure>
      <figcaption>{block.request.why}</figcaption>
      <p>Couldn't load the video</p>
      <button
        type="button"
        onClick={() => {
          onRetry(media);
        }}
      >
        Retry
      </button>
    </figure>
  );
}
