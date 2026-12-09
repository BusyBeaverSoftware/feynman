// Plays a lesson's narration rows in block order, through one audio element.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { readMedia } from "../ipc/media";
import type { Media } from "../ipc/types";

const MIME = "audio/ogg; codecs=opus";

export interface Narration {
  /** The narration rows, in block order. */
  rows: Media[];
  playing: boolean;
  /** The block being read, or paused in; undefined when nothing has started or the last one ended. */
  activeBlockIndex: number | undefined;
  /** 0-based, among `rows`. */
  position: number;
  /** Waiting for the row at `position` to be generated. */
  waiting: boolean;
  /** The audio could not be loaded or played. */
  playFailed: boolean;
  toggle: () => void;
}

export function useNarration(media: Media[]): Narration {
  const rows = useMemo(
    () =>
      media
        .filter((row) => row.kind === "narration" && row.blockIndex !== null)
        .sort((a, b) => (a.blockIndex ?? 0) - (b.blockIndex ?? 0)),
    [media],
  );
  const [playing, setPlaying] = useState(false);
  const [engaged, setEngaged] = useState(false); // playing, or paused part-way
  const [position, setPosition] = useState(0);
  const [playFailed, setPlayFailed] = useState(false);
  const audio = useRef<HTMLAudioElement>();
  const loaded = useRef<{ id: string; url: string }>(); // the row in the element, and its blob URL

  const row = rows.at(position);
  const rowId = row?.id;
  const rowStatus = row?.status;
  const total = rows.length;

  const element = useCallback(() => (audio.current ??= new Audio()), []);

  const release = useCallback(() => {
    if (loaded.current) URL.revokeObjectURL(loaded.current.url);
    loaded.current = undefined;
  }, []);

  // The element's own events, and cleaning up after it.
  useEffect(() => {
    const el = element();
    const ended = () => {
      release();
      setPosition((current) => current + 1);
    };
    const failed = () => {
      setPlaying(false);
      setPlayFailed(true);
    };
    el.addEventListener("ended", ended);
    el.addEventListener("error", failed);
    return () => {
      el.removeEventListener("ended", ended);
      el.removeEventListener("error", failed);
      el.pause();
      release();
    };
  }, [element, release]);

  // Past the last row the reading is over; a failed row is skipped.
  useEffect(() => {
    if (!playing) return;
    if (position >= total) {
      setPlaying(false);
      setEngaged(false);
      setPosition(0);
    } else if (rowStatus === "failed") {
      setPosition((current) => current + 1);
    }
  }, [playing, position, total, rowStatus]);

  // Reads the current row, once it is ready.
  useEffect(() => {
    const el = element();
    if (!playing) {
      el.pause();
      return;
    }
    if (rowId === undefined || rowStatus !== "ready") return; // a pending row is waited for
    let ignore = false;
    async function start(id: string) {
      if (loaded.current?.id !== id) {
        const bytes = await readMedia(id);
        if (ignore) return;
        release();
        const url = URL.createObjectURL(new Blob([bytes], { type: MIME }));
        loaded.current = { id, url };
        el.src = url;
      }
      await el.play();
    }
    start(rowId).catch((error: unknown) => {
      if (ignore) return; // paused, or moved on, meanwhile
      console.error("narration failed", error);
      setPlaying(false);
      setPlayFailed(true);
    });
    return () => {
      ignore = true;
    };
  }, [element, release, playing, rowId, rowStatus]);

  const toggle = useCallback(() => {
    if (rows.every((r) => r.status === "failed")) return; // nothing to read (also when there are no rows)
    setPlayFailed(false);
    setEngaged(true);
    setPlaying((current) => !current);
  }, [rows]);

  return {
    rows,
    playing,
    activeBlockIndex: engaged ? (row?.blockIndex ?? undefined) : undefined,
    position,
    waiting: playing && rowStatus === "pending",
    playFailed,
    toggle,
  };
}
