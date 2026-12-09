import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { getProgress } from "../ipc/progress";
import type { Progress as ProgressData } from "../ipc/types";
import { Progress } from "./Progress";

vi.mock("../ipc/progress");

const days = Array.from({ length: 30 }, (_, index) => ({
  day: `2026-01-${String(index + 1).padStart(2, "0")}`,
  count: index === 29 ? 4 : index === 28 ? 2 : 0,
}));

const empty: ProgressData = {
  courses: [],
  dueToday: 0,
  dueNext7Days: 0,
  reviewsPerDay: days.map((day) => ({ ...day, count: 0 })),
  studyMs: 0,
  spend: [],
};

const full: ProgressData = {
  courses: [
    {
      id: "c1",
      title: "Linear algebra",
      depth: 3,
      lessonsTotal: 5,
      lessonsCompleted: 2,
      assessments: [{ lessonTitle: "Vectors", assessmentKey: "final", score: 0.625 }],
      objectives: [{ key: "dot", text: "Compute a dot product", mastery: 0.8 }],
    },
  ],
  dueToday: 3,
  dueNext7Days: 9,
  reviewsPerDay: days,
  studyMs: 5_400_000 + 60_000 * 7,
  spend: [{ provider: "anthropic", monthToDateUsd: 1.5, allTimeUsd: 12.25 }],
};

async function renderProgress(data: ProgressData) {
  vi.mocked(getProgress).mockResolvedValue(data);
  render(
    <MemoryRouter>
      <Progress />
    </MemoryRouter>,
  );
  await act(() => Promise.resolve());
}

describe("Progress", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("shows every section from the data, in order", async () => {
    await renderProgress(full);
    const headings = screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent);
    expect(headings).toEqual(["Courses", "Review", "Study time", "Spend"]);
    expect(screen.getByText("2 of 5 lessons completed")).toBeInTheDocument();
    expect(screen.getByText("Vectors, final: 63%")).toBeInTheDocument();
    expect(screen.getByText("Due today: 3")).toBeInTheDocument();
    expect(screen.getByText("Due within the next 7 days: 9")).toBeInTheDocument();
    expect(screen.getByText("6 reviews in the last 30 days")).toBeInTheDocument();
    expect(screen.getByText("1 h 37 min")).toBeInTheDocument();
    expect(screen.getByText("anthropic: $1.50 this month, $12.25 all time")).toBeInTheDocument();
  });

  it("prints each objective's text and its mastery as a whole percentage beside the meter", async () => {
    await renderProgress(full);
    const meter = screen.getByRole("meter", { name: "Compute a dot product" });
    expect(meter).toHaveAttribute("value", "0.8");
    expect(meter.parentElement).toHaveTextContent("80%");
  });

  it("draws 30 labelled bars, empty days at zero height", async () => {
    await renderProgress(full);
    const last = screen.getByLabelText("2026-01-30: 4 reviews");
    expect(screen.getByLabelText("2026-01-29: 2 reviews")).toBeInTheDocument();
    expect(screen.getByLabelText("2026-01-01: 0 reviews")).toBeInTheDocument();
    expect(screen.getAllByLabelText(/^2026-01-\d\d: \d+ reviews?$/)).toHaveLength(30);
    expect(last.firstElementChild).toHaveStyle({ height: "100%" });
    expect(screen.getByLabelText("2026-01-29: 2 reviews").firstElementChild).toHaveStyle({ height: "50%" });
    expect(screen.getByLabelText("2026-01-01: 0 reviews").firstElementChild).toHaveStyle({ height: "0%" });
  });

  it("shows an empty state for each section and no error", async () => {
    await renderProgress(empty);
    for (const text of ["No courses yet.", "No reviews yet.", "No study time recorded yet.", "Nothing spent yet."]) {
      expect(screen.getByText(text)).toBeInTheDocument();
    }
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows why loading failed", async () => {
    vi.mocked(getProgress).mockRejectedValue("disk gone");
    render(
      <MemoryRouter>
        <Progress />
      </MemoryRouter>,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load your progress: disk gone");
  });

  it("opens from the Progress link in the left rail", async () => {
    vi.mocked(getProgress).mockResolvedValue(empty);
    render(<App />);
    fireEvent.click(screen.getByRole("link", { name: /Progress/ }));
    expect(await screen.findByRole("heading", { level: 1, name: "Progress" })).toBeInTheDocument();
  });
});
