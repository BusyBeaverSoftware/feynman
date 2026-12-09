import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readMedia } from "../ipc/media";
import type { Media } from "../ipc/types";
import { ImageBlock } from "./ImageBlock";
import type { Block } from "./schema";

vi.mock("../ipc/media");

const block: Extract<Block, { kind: "image" }> = {
  kind: "image",
  request: { query: "honeybee anatomy", alt: "A honeybee, side on", purpose: "illustrative", allowGenerated: false },
};

function row(patch: Partial<Media>): Media {
  return {
    id: "media-1",
    courseId: "course-1",
    lessonId: "lesson-1",
    blockIndex: 0,
    kind: "image",
    status: "pending",
    requestJson: null,
    localPath: null,
    remoteUrl: null,
    source: null,
    license: null,
    attribution: null,
    sha256: null,
    failure: null,
    mime: "image/jpeg",
    ...patch,
  };
}

const revoke = vi.fn();

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(readMedia).mockResolvedValue(new ArrayBuffer(8));
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:bee", revokeObjectURL: revoke }));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ImageBlock", () => {
  it("shows a ready image with its attribution and licence", async () => {
    render(
      <ImageBlock
        block={block}
        media={row({ status: "ready", attribution: "J. Smith", license: "CC BY-SA 4.0" })}
        onRetry={vi.fn()}
      />,
    );

    const image = await screen.findByRole("img", { name: "A honeybee, side on" });
    expect(image).toHaveAttribute("src", "blob:bee");
    expect(screen.getByRole("figure")).toContainElement(image);
    expect(screen.getByText("J. Smith · CC BY-SA 4.0")).toBeInTheDocument();
    expect(readMedia).toHaveBeenCalledWith("media-1");
  });

  it("revokes the blob URL on unmount", async () => {
    const { unmount } = render(<ImageBlock block={block} media={row({ status: "ready" })} onRetry={vi.fn()} />);
    await screen.findByRole("img");

    unmount();

    expect(revoke).toHaveBeenCalledWith("blob:bee");
  });

  it("shows a busy placeholder while pending, and before any row exists", () => {
    const { rerender } = render(<ImageBlock block={block} media={row({})} onRetry={vi.fn()} />);
    expect(screen.getByText("Finding an image…")).toHaveAttribute("aria-busy", "true");

    rerender(<ImageBlock block={block} onRetry={vi.fn()} />);
    expect(screen.getByText("Finding an image…")).toHaveAttribute("aria-busy", "true");
  });

  it("says no image was found, without Retry", () => {
    render(<ImageBlock block={block} media={row({ status: "failed", failure: "no_match" })} onRetry={vi.fn()} />);

    expect(screen.getByText("A honeybee, side on")).toBeInTheDocument();
    expect(screen.getByText("No suitable licensed image found")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("offers Retry after a network failure", () => {
    const failed = row({ status: "failed", failure: "network" });
    const onRetry = vi.fn();
    render(<ImageBlock block={block} media={failed} onRetry={onRetry} />);

    expect(screen.getByText("A honeybee, side on")).toBeInTheDocument();
    expect(screen.getByText("Couldn't load the image")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledWith(failed);
  });
});
