import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readMedia } from "../ipc/media";
import type { Media } from "../ipc/types";
import type { Block } from "./schema";
import { VideoBlock } from "./VideoBlock";

vi.mock("../ipc/media");

const block: Extract<Block, { kind: "video" }> = {
  kind: "video",
  request: { query: "how prisms work", maxMinutes: 6, why: "See light split into colours" },
};

const EMBED = "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ";

function row(patch: Partial<Media>): Media {
  return {
    id: "media-1",
    courseId: "course-1",
    lessonId: "lesson-1",
    blockIndex: 0,
    kind: "video",
    status: "ready",
    requestJson: null,
    localPath: "media/thumb.jpg",
    remoteUrl: EMBED,
    source: "youtube",
    license: null,
    attribution: "Some Channel",
    sha256: "s",
    failure: null,
    mime: "image/jpeg",
    title: "How a prism works",
    ...patch,
  };
}

function setOnline(online: boolean) {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(online);
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(readMedia).mockResolvedValue(new ArrayBuffer(8));
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:thumb", revokeObjectURL: vi.fn() }));
  setOnline(true);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("VideoBlock", () => {
  it("embeds the video through youtube-nocookie, with a title and no autoplay", () => {
    const { container } = render(<VideoBlock block={block} media={row({})} onRetry={vi.fn()} />);

    const frame = container.querySelector("iframe");
    expect(frame).toHaveAttribute("src", EMBED);
    expect(frame?.getAttribute("src")).not.toContain("autoplay");
    expect(frame?.getAttribute("allow")).not.toContain("autoplay");
    expect(frame).toHaveAttribute("title", "How a prism works");
    expect(screen.getByText("How a prism works · Some Channel")).toBeInTheDocument();
    expect(readMedia).not.toHaveBeenCalled();
  });

  it("shows the stored thumbnail, the title and 'Available when online' when offline", async () => {
    setOnline(false);
    const { container } = render(<VideoBlock block={block} media={row({})} onRetry={vi.fn()} />);

    expect(container.querySelector("iframe")).toBeNull();
    expect(await screen.findByText(/Available when online/)).toBeInTheDocument();
    expect(screen.getByText(/How a prism works/)).toBeInTheDocument();
    expect(container.querySelector("img")).toHaveAttribute("src", "blob:thumb");
    expect(readMedia).toHaveBeenCalledWith("media-1");
  });

  it("switches between the embed and the thumbnail as the connection comes and goes", async () => {
    const { container } = render(<VideoBlock block={block} media={row({})} onRetry={vi.fn()} />);
    expect(container.querySelector("iframe")).not.toBeNull();

    setOnline(false);
    act(() => {
      window.dispatchEvent(new Event("offline"));
    });
    expect(container.querySelector("iframe")).toBeNull();
    expect(await screen.findByText(/Available when online/)).toBeInTheDocument();

    setOnline(true);
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    expect(container.querySelector("iframe")).not.toBeNull();
  });

  it("offers Retry after a network failure, such as an exceeded quota", () => {
    const failed = row({ status: "failed", failure: "network", remoteUrl: null });
    const onRetry = vi.fn();
    render(<VideoBlock block={block} media={failed} onRetry={onRetry} />);

    expect(screen.getByText("See light split into colours")).toBeInTheDocument();
    expect(screen.getByText("Couldn't load the video")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledWith(failed);
  });

  it("shows nothing when no video was found, or there is no row", () => {
    const { container, rerender } = render(
      <VideoBlock block={block} media={row({ status: "failed", failure: "no_match" })} onRetry={vi.fn()} />,
    );
    expect(container).toBeEmptyDOMElement();

    rerender(<VideoBlock block={block} onRetry={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("shows a busy placeholder while pending", () => {
    render(<VideoBlock block={block} media={row({ status: "pending", remoteUrl: null })} onRetry={vi.fn()} />);

    expect(screen.getByText("Finding a video…")).toHaveAttribute("aria-busy", "true");
  });

  it("embeds nothing but a youtube-nocookie embed URL", () => {
    for (const remoteUrl of [
      "https://www.youtube.com/embed/dQw4w9WgXcQ",
      "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1",
      "https://www.youtube-nocookie.com/embed/short",
      "http://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
      "javascript:alert(1)",
      null,
    ]) {
      const { container, unmount } = render(<VideoBlock block={block} media={row({ remoteUrl })} onRetry={vi.fn()} />);

      expect(container.querySelector("iframe"), String(remoteUrl)).toBeNull();
      expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
      unmount();
    }
  });
});
