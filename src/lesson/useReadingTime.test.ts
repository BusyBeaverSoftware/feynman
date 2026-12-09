import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addReadingTime } from "../ipc/db";
import { useReadingTime } from "./useReadingTime";

vi.mock("../ipc/db", () => ({ addReadingTime: vi.fn(() => Promise.resolve()) }));

let focused = true;
let visibility = "visible";

function saved(lessonId = "l1"): number {
  return vi
    .mocked(addReadingTime)
    .mock.calls.filter(([id]) => id === lessonId)
    .reduce((sum, [, ms]) => sum + ms, 0);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(addReadingTime).mockClear();
  focused = true;
  visibility = "visible";
  vi.spyOn(document, "hasFocus").mockImplementation(() => focused);
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("useReadingTime", () => {
  it("saves every 30 s and on unmount", () => {
    const { unmount } = renderHook(() => {
      useReadingTime("l1");
    });
    vi.advanceTimersByTime(30_000);
    expect(saved()).toBe(30_000);
    vi.advanceTimersByTime(15_000);
    unmount();
    expect(saved()).toBe(45_000);
  });

  it("counts nothing after a blur", () => {
    const { unmount } = renderHook(() => {
      useReadingTime("l1");
    });
    vi.advanceTimersByTime(10_000);
    focused = false;
    window.dispatchEvent(new Event("blur"));
    vi.advanceTimersByTime(60_000);
    unmount();
    expect(saved()).toBe(10_000);
  });

  it("counts nothing while the document is hidden", () => {
    visibility = "hidden";
    const { unmount } = renderHook(() => {
      useReadingTime("l1");
    });
    document.dispatchEvent(new Event("visibilitychange"));
    vi.advanceTimersByTime(60_000);
    unmount();
    expect(saved()).toBe(0);
  });

  it("stops after 10 idle minutes and resumes on input", () => {
    const { unmount } = renderHook(() => {
      useReadingTime("l1");
    });
    vi.advanceTimersByTime(15 * 60_000);
    expect(saved()).toBe(600_000);
    window.dispatchEvent(new KeyboardEvent("keydown"));
    vi.advanceTimersByTime(5_000);
    unmount();
    expect(saved()).toBe(605_000);
  });

  it("flushes to the old lesson when the lesson changes", () => {
    const { rerender, unmount } = renderHook(
      ({ id }) => {
        useReadingTime(id);
      },
      { initialProps: { id: "l1" } },
    );
    vi.advanceTimersByTime(7_000);
    rerender({ id: "l2" });
    expect(saved("l1")).toBe(7_000);
    vi.advanceTimersByTime(3_000);
    unmount();
    expect(saved("l2")).toBe(3_000);
  });
});
