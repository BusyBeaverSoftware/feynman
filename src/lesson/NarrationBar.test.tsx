import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useShortcut } from "../keyboard/useShortcut";
import { listLessonMedia, narrateLesson, onMediaUpdated, readMedia, retryMedia } from "../ipc/media";
import { getSettings, type AppSettings } from "../ipc/settings";
import type { Media, MediaStatus } from "../ipc/types";
import { NarrationBar } from "./NarrationBar";
import { useLessonMedia } from "./useLessonMedia";
import { useNarration } from "./useNarration";

vi.mock("../ipc/media");
vi.mock("../ipc/settings");

let emit: (media: Media) => void;
const unlisten = vi.fn();

function row(id: string, blockIndex: number, status: MediaStatus, kind: Media["kind"] = "narration"): Media {
  return {
    id,
    courseId: "course-1",
    lessonId: "lesson-1",
    blockIndex,
    kind,
    status,
    requestJson: null,
    localPath: null,
    remoteUrl: null,
    source: null,
    license: null,
    attribution: null,
    sha256: null,
    failure: status === "failed" ? "network" : null,
    mime: null,
    title: null,
  };
}

function Harness() {
  const media = useLessonMedia("lesson-1");
  const narration = useNarration(media);
  useShortcut("narration", narration.toggle);
  return (
    <>
      <p data-testid="active">{String(narration.activeBlockIndex)}</p>
      <NarrationBar lessonId="lesson-1" narration={narration} />
    </>
  );
}

function renderBar(rows: Media[], autoNarrate = true) {
  vi.mocked(listLessonMedia).mockResolvedValue(rows);
  vi.mocked(getSettings).mockResolvedValue({ "tts.autoNarrate": autoNarrate } as AppSettings);
  return render(<Harness />, { wrapper: StrictMode });
}

const play = vi.fn<(this: HTMLMediaElement) => Promise<void>>();
const pause = vi.fn();
const createObjectURL = vi.fn(() => "blob:narration");
const revokeObjectURL = vi.fn();

/** The audio elements the hook created, in order. */
const audios: HTMLAudioElement[] = [];

beforeEach(() => {
  vi.resetAllMocks();
  audios.length = 0;
  vi.mocked(onMediaUpdated).mockImplementation((callback) => {
    emit = callback;
    return Promise.resolve(unlisten);
  });
  vi.mocked(readMedia).mockResolvedValue(new ArrayBuffer(4));
  vi.mocked(retryMedia).mockResolvedValue();
  vi.mocked(narrateLesson).mockResolvedValue();
  play.mockImplementation(function (this: HTMLMediaElement) {
    audios.push(this);
    return Promise.resolve();
  });
  HTMLMediaElement.prototype.play = play;
  HTMLMediaElement.prototype.pause = pause;
  createObjectURL.mockReturnValue("blob:narration");
  URL.createObjectURL = createObjectURL;
  URL.revokeObjectURL = revokeObjectURL;
});

const playButton = () => screen.findByRole("button", { name: /narration \(Space\)/ });
const lastAudio = () => audios[audios.length - 1] as HTMLAudioElement;

describe("NarrationBar", () => {
  it("is hidden when the lesson has no narration rows", async () => {
    renderBar([row("img", 0, "ready", "image")]);
    await waitFor(() => {
      expect(listLessonMedia).toHaveBeenCalled();
    });
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("reads the ready rows in block order, highlighting each, and stops at the end", async () => {
    renderBar([row("b", 4, "ready"), row("a", 1, "ready")]);
    fireEvent.click(await playButton());

    expect(await screen.findByRole("button", { name: "Pause narration (Space)" })).toBeInTheDocument();
    expect(await screen.findByText("Reading block 1 of 2")).toBeInTheDocument();
    expect(readMedia).toHaveBeenLastCalledWith("a");
    expect(screen.getByTestId("active")).toHaveTextContent("1");
    expect(createObjectURL).toHaveBeenCalledWith(expect.objectContaining({ type: "audio/ogg; codecs=opus" }));

    act(() => {
      lastAudio().dispatchEvent(new Event("ended"));
    });
    expect(await screen.findByText("Reading block 2 of 2")).toBeInTheDocument();
    expect(readMedia).toHaveBeenLastCalledWith("b");
    expect(screen.getByTestId("active")).toHaveTextContent("4");
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:narration");

    act(() => {
      lastAudio().dispatchEvent(new Event("ended"));
    });
    expect(await playButton()).toHaveAccessibleName("Play narration (Space)");
    expect(screen.getByTestId("active")).toHaveTextContent("undefined");
  });

  it("waits for a pending row and resumes when it is updated, skipping a failed one", async () => {
    renderBar([row("a", 0, "pending"), row("b", 1, "failed"), row("c", 2, "ready")]);
    fireEvent.click(await playButton());
    expect(await screen.findByText("Preparing narration…")).toBeInTheDocument();
    expect(readMedia).not.toHaveBeenCalled();

    act(() => {
      emit(row("a", 0, "ready"));
    });
    await waitFor(() => {
      expect(readMedia).toHaveBeenLastCalledWith("a");
    });
    act(() => {
      lastAudio().dispatchEvent(new Event("ended"));
    });
    await waitFor(() => {
      expect(readMedia).toHaveBeenLastCalledWith("c");
    });
  });

  it("pauses and plays again without loading the file twice", async () => {
    renderBar([row("a", 0, "ready")]);
    fireEvent.click(await playButton());
    await screen.findByText("Reading block 1 of 1");
    fireEvent.click(screen.getByRole("button", { name: "Pause narration (Space)" }));
    await waitFor(() => {
      expect(pause).toHaveBeenCalled();
    });
    fireEvent.click(await playButton());
    await waitFor(() => {
      expect(play).toHaveBeenCalledTimes(2);
    });
    expect(readMedia).toHaveBeenCalledTimes(1);
  });

  it("toggles with Space, except on a button", async () => {
    renderBar([row("a", 0, "ready")]);
    const button = await playButton();
    fireEvent.keyDown(button, { key: " " });
    expect(readMedia).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: " " });
    expect(await screen.findByText("Reading block 1 of 1")).toBeInTheDocument();
  });

  it("reports failed rows and retries each of them", async () => {
    renderBar([row("a", 0, "failed"), row("b", 1, "failed"), row("c", 2, "ready")]);
    expect(await screen.findByText("Narration for 2 blocks failed")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retryMedia).toHaveBeenCalledTimes(2);
    expect(retryMedia).toHaveBeenCalledWith("a");
    expect(retryMedia).toHaveBeenCalledWith("b");
  });

  it("offers Generate narration when auto-narrate is off and the rows are pending", async () => {
    renderBar([row("a", 0, "pending")], false);
    fireEvent.click(await screen.findByRole("button", { name: "Generate narration" }));
    expect(narrateLesson).toHaveBeenCalledWith("lesson-1");
    expect(await screen.findByText("Preparing narration…")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Generate narration" })).toBeNull();
  });

  it("shows no Generate button when auto-narrate is on", async () => {
    renderBar([row("a", 0, "pending")]);
    expect(await screen.findByText("Preparing narration…")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Generate narration" })).toBeNull();
  });

  it("reports audio that cannot be played", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.mocked(readMedia).mockRejectedValue(new Error("gone"));
    renderBar([row("a", 0, "ready")]);
    fireEvent.click(await playButton());
    expect(await screen.findByText("The narration could not be played")).toBeInTheDocument();
  });

  it("releases the blob URL and unsubscribes on unmount", async () => {
    const view = renderBar([row("a", 0, "ready")]);
    fireEvent.click(await playButton());
    await screen.findByText("Reading block 1 of 1");
    view.unmount();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:narration");
    expect(unlisten).toHaveBeenCalled();
  });
});
