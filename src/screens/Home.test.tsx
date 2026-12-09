import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { StrictMode } from "react";
import { MemoryRouter, Route, Routes, useParams } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEPTH_LEVELS } from "../depth/levels";
import { estimateCost, monthToDateSpend } from "../ipc/cost";
import { listRecentCourses } from "../ipc/db";
import { startGeneration } from "../ipc/gen";
import { countDueCards } from "../ipc/review";
import { hasSecret } from "../ipc/secrets";
import { getSettings, type AppSettings } from "../ipc/settings";
import type { Course } from "../ipc/types";
import { Home } from "./Home";

vi.mock("../ipc/cost");
vi.mock("../ipc/db");
// Only the commands are mocked: GENERATABLE_DEPTHS is data, and an automock would empty it.
vi.mock("../ipc/gen", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../ipc/gen")>()),
  startGeneration: vi.fn(),
}));
vi.mock("../ipc/review");
vi.mock("../ipc/secrets");
vi.mock("../ipc/settings");

// Home reads only the two cost thresholds.
const THRESHOLDS = { "cost.confirmAboveUsd": 1, "cost.monthlyWarnUsd": 100 } as AppSettings;
/** The estimates of depths 1 to 5; only depth 5 is above the confirm threshold. */
const ESTIMATES = [0.004, 0.06, 0.2, 0.6, 3.5];
const estimateOf = (depth: number) => ESTIMATES[depth - 1] ?? 0;

function course(id: string, fields: Partial<Course> = {}): Course {
  return {
    id,
    query: `query of ${id}`,
    depth: 3,
    title: `Title of ${id}`,
    status: "ready",
    planJson: null,
    reviewEnabled: false,
    createdAt: "2026-01-01T00:00:00.000Z",
    lastOpenedAt: null,
    ...fields,
  };
}

function Reader() {
  return <p>Reading {useParams().courseId}</p>;
}

function Answer() {
  return <p>Answer {useParams().courseId}</p>;
}

/** Renders Home and waits for the keyring and the database to have answered. */
async function renderHome() {
  render(
    <StrictMode>
      <MemoryRouter>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/course/:courseId" element={<Reader />} />
          <Route path="/answer/:courseId" element={<Answer />} />
          <Route path="/settings" element={<p>Settings screen</p>} />
        </Routes>
      </MemoryRouter>
    </StrictMode>,
  );
  await act(() => Promise.resolve());
}

const queryBox = () => screen.getByRole("textbox", { name: "What do you want to learn?" });
const learnButton = () => screen.getByRole("button", { name: "Learn" });
const type = (text: string) => fireEvent.change(queryBox(), { target: { value: text } });
const depthRadio = (name: string) => screen.getByRole("radio", { name });

describe("Home", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(hasSecret).mockResolvedValue(true);
    vi.mocked(listRecentCourses).mockResolvedValue([]);
    vi.mocked(startGeneration).mockResolvedValue("course-9");
    vi.mocked(estimateCost).mockImplementation((depth) => Promise.resolve(estimateOf(depth)));
    vi.mocked(monthToDateSpend).mockResolvedValue(0);
    vi.mocked(getSettings).mockResolvedValue(THRESHOLDS);
    vi.mocked(countDueCards).mockResolvedValue(0);
  });

  it("starts a Lesson generation and opens the new course", async () => {
    await renderHome();
    type("  how does TCP congestion control work  ");
    fireEvent.click(depthRadio("Explainer"));
    fireEvent.click(depthRadio("Lesson"));
    fireEvent.click(learnButton());

    expect(await screen.findByText("Reading course-9")).toBeInTheDocument();
    expect(startGeneration).toHaveBeenCalledExactlyOnceWith("how does TCP congestion control work", 3);
  });

  it("starts an Explainer generation at depth 2", async () => {
    await renderHome();
    type("why is the sky blue");
    fireEvent.click(depthRadio("Explainer"));
    fireEvent.click(learnButton());

    expect(await screen.findByText("Reading course-9")).toBeInTheDocument();
    expect(startGeneration).toHaveBeenCalledWith("why is the sky blue", 2);
  });

  it("starts a quick answer at depth 1 and opens its answer screen", async () => {
    await renderHome();
    type("why is the sky blue");
    fireEvent.click(depthRadio("Quick direct answer"));
    fireEvent.click(learnButton());

    expect(await screen.findByText("Answer course-9")).toBeInTheDocument();
    expect(startGeneration).toHaveBeenCalledExactlyOnceWith("why is the sky blue", 1);
  });

  it("starts only one generation while the first is pending", async () => {
    vi.mocked(startGeneration).mockReturnValue(new Promise(() => undefined));
    await renderHome();
    type("TCP");
    fireEvent.click(learnButton());
    expect(learnButton()).toBeDisabled();

    fireEvent.submit(queryBox());
    expect(startGeneration).toHaveBeenCalledTimes(1);
  });

  it("limits the query to 500 characters", async () => {
    await renderHome();
    expect(queryBox()).toHaveAttribute("maxlength", "500");
  });

  it.each(["", "   "])("does not learn from the query %j", async (query) => {
    await renderHome();
    type(query);
    expect(learnButton()).toBeDisabled();

    fireEvent.submit(queryBox());
    expect(startGeneration).not.toHaveBeenCalled();
  });

  it("shows all five depths, with Lesson chosen and only depths 1 to 3 enabled", async () => {
    await renderHome();
    const radios = within(screen.getByRole("group", { name: "Depth" })).getAllByRole("radio");

    expect(radios).toHaveLength(5);
    for (const [index, level] of Object.values(DEPTH_LEVELS).entries()) {
      const radio = depthRadio(level.name);
      expect(radio).toBe(radios[index]);
      const cost = ["< $0.01", "$0.06", "$0.20", "$0.60", "$3.50"][index] ?? "";
      if (level.depth <= 3) {
        expect(radio).toBeEnabled();
        expect(radio).toHaveAccessibleDescription(`${level.structure} · estimated ${cost}`);
      } else {
        expect(radio).toBeDisabled();
        expect(radio).toHaveAccessibleDescription(`${level.structure} (coming later) · estimated ${cost}`);
      }
    }
    expect(depthRadio("Lesson")).toBeChecked();
  });

  it("disables Learn without an Anthropic key and links to Settings", async () => {
    vi.mocked(hasSecret).mockResolvedValue(false);
    await renderHome();
    type("TCP");

    expect(hasSecret).toHaveBeenCalledWith("anthropic");
    expect(learnButton()).toBeDisabled();
    fireEvent.submit(queryBox());
    expect(startGeneration).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("link", { name: "Add one in Settings" }));
    expect(await screen.findByText("Settings screen")).toBeInTheDocument();
  });

  it("lists the recent courses in the order returned, each linking to its course", async () => {
    vi.mocked(listRecentCourses).mockResolvedValue([
      course("b", { depth: 2, status: "planning", title: null }),
      course("a"),
      course("q", { depth: 1 }),
    ]);
    await renderHome();

    expect(listRecentCourses).toHaveBeenCalledWith(8);
    const items = within(screen.getByRole("list")).getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual([
      "query of b Explainer · planning",
      "Title of a Lesson · ready",
      "Title of q Quick direct answer · ready",
    ]);
    expect(screen.getByRole("link", { name: "query of b" })).toHaveAttribute("href", "/course/b");

    expect(screen.getByRole("link", { name: "Title of q" })).toHaveAttribute("href", "/answer/q");

    fireEvent.click(screen.getByRole("link", { name: "Title of a" }));
    expect(await screen.findByText("Reading a")).toBeInTheDocument();
  });

  it("says where courses will appear when there are none", async () => {
    await renderHome();
    expect(screen.getByText("Your courses will appear here")).toBeInTheDocument();
  });

  it("shows a generation error and stays usable", async () => {
    vi.mocked(startGeneration).mockRejectedValueOnce("no connection");
    await renderHome();
    type("TCP");
    fireEvent.click(learnButton());

    expect(await screen.findByRole("alert")).toHaveTextContent("The course could not be started: no connection");
    expect(queryBox()).toHaveValue("TCP");
    expect(learnButton()).toBeEnabled();

    fireEvent.click(learnButton());
    expect(await screen.findByText("Reading course-9")).toBeInTheDocument();
  });

  it("reports a keyring and a database that cannot be read", async () => {
    vi.mocked(hasSecret).mockRejectedValue("locked");
    vi.mocked(listRecentCourses).mockRejectedValue("no database");
    await renderHome();

    expect(screen.getAllByRole("alert").map((alert) => alert.textContent)).toEqual([
      "Could not check for a saved key: locked",
      "Could not load the recent courses: no database",
    ]);
  });

  const pressAlt = (digit: number) =>
    fireEvent.keyDown(queryBox(), { key: String(digit), code: `Digit${String(digit)}`, altKey: true });
  const pressCtrlEnter = () => fireEvent.keyDown(queryBox(), { key: "Enter", ctrlKey: true });

  it("selects an enabled depth with Alt and its number", async () => {
    await renderHome();

    pressAlt(1);
    expect(depthRadio("Quick direct answer")).toBeChecked();
    pressAlt(2);
    expect(depthRadio("Explainer")).toBeChecked();
    pressAlt(3);
    expect(depthRadio("Lesson")).toBeChecked();
  });

  it.each([4, 5])("ignores Alt+%i while that depth is disabled", async (digit) => {
    await renderHome();
    pressAlt(digit);
    expect(depthRadio("Lesson")).toBeChecked();
  });

  it("starts Learn on Ctrl+Enter, once", async () => {
    vi.mocked(startGeneration).mockReturnValue(new Promise(() => undefined));
    await renderHome();
    type("TCP");
    pressCtrlEnter();
    pressCtrlEnter();

    expect(startGeneration).toHaveBeenCalledExactlyOnceWith("TCP", 3);
  });

  it.each([
    ["the query is empty", true, ""],
    ["there is no key", false, "TCP"],
  ])("ignores Ctrl+Enter while %s", async (_case, hasKey, query) => {
    vi.mocked(hasSecret).mockResolvedValue(hasKey);
    await renderHome();
    type(query);
    pressCtrlEnter();

    expect(startGeneration).not.toHaveBeenCalled();
  });

  describe("cost", () => {
    // Depths 4 and 5 cannot be chosen yet, so the chosen depth's estimate is mocked high.
    const expensive = () => vi.mocked(estimateCost).mockResolvedValue(2.4);
    const confirmPanel = () => screen.queryByRole("group", { name: "Confirm cost" });

    async function askToLearn() {
      await renderHome();
      type("TCP");
      fireEvent.click(learnButton());
    }

    it("asks inside the page before an estimate above the threshold, and starts on Confirm", async () => {
      expensive();
      await askToLearn();

      expect(confirmPanel()).toHaveTextContent("This generation is estimated to cost $2.40.");
      const confirm = screen.getByRole("button", { name: "Confirm" });
      expect(confirm).toHaveFocus();
      expect(startGeneration).not.toHaveBeenCalled();

      fireEvent.click(confirm);
      expect(await screen.findByText("Reading course-9")).toBeInTheDocument();
      expect(startGeneration).toHaveBeenCalledExactlyOnceWith("TCP", 3);
    });

    it("does not start on Cancel, and returns focus to Learn", async () => {
      expensive();
      await askToLearn();
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

      expect(confirmPanel()).not.toBeInTheDocument();
      expect(learnButton()).toHaveFocus();
      expect(startGeneration).not.toHaveBeenCalled();
    });

    it("does not let a second submit stand in for Confirm", async () => {
      expensive();
      await askToLearn();
      fireEvent.submit(queryBox());

      expect(confirmPanel()).toBeInTheDocument();
      expect(startGeneration).not.toHaveBeenCalled();
    });

    it("asks before Ctrl+Enter too, and a second press does not stand in for Confirm", async () => {
      expensive();
      await renderHome();
      type("TCP");
      pressCtrlEnter();
      pressCtrlEnter();

      expect(confirmPanel()).toBeInTheDocument();
      expect(startGeneration).not.toHaveBeenCalled();
    });

    it.each([
      ["the query", () => type("UDP")],
      ["the depth", () => fireEvent.click(depthRadio("Explainer"))],
      ["the depth by shortcut", () => pressAlt(2)],
    ])("withdraws the question when %s changes", async (_, change) => {
      expensive();
      await askToLearn();
      change();

      expect(confirmPanel()).not.toBeInTheDocument();
      expect(startGeneration).not.toHaveBeenCalled();
    });

    it("starts a depth under the threshold with no confirm step", async () => {
      await renderHome();
      type("TCP");
      fireEvent.click(depthRadio("Explainer"));
      fireEvent.click(learnButton());

      expect(confirmPanel()).not.toBeInTheDocument();
      expect(startGeneration).toHaveBeenCalledExactlyOnceWith("TCP", 2);
      expect(await screen.findByText("Reading course-9")).toBeInTheDocument();
    });

    it("takes the threshold from the settings", async () => {
      vi.mocked(getSettings).mockResolvedValue({ ...THRESHOLDS, "cost.confirmAboveUsd": 0.1 });
      await askToLearn();

      expect(confirmPanel()).toHaveTextContent("$0.20");
      expect(startGeneration).not.toHaveBeenCalled();
    });

    it.each(["estimates", "settings"])("keeps Learn disabled while the %s are loading", async (which) => {
      const pending = new Promise<never>(() => undefined);
      if (which === "estimates") vi.mocked(estimateCost).mockReturnValue(pending);
      else vi.mocked(getSettings).mockReturnValue(pending);
      await renderHome();
      type("TCP");

      expect(learnButton()).toBeDisabled();
      fireEvent.submit(queryBox());
      expect(startGeneration).not.toHaveBeenCalled();
    });

    it("learns without an estimate when it cannot be had", async () => {
      vi.mocked(estimateCost).mockRejectedValue("no database");
      await renderHome();

      expect(screen.getByRole("alert")).toHaveTextContent("Could not estimate the cost: no database");
      expect(depthRadio("Lesson")).toHaveAccessibleDescription(DEPTH_LEVELS[3].structure);
      type("TCP");
      fireEvent.click(learnButton());
      expect(confirmPanel()).not.toBeInTheDocument();
      expect(await screen.findByText("Reading course-9")).toBeInTheDocument();
    });

    it("learns without a confirm step when the thresholds cannot be read", async () => {
      expensive();
      vi.mocked(getSettings).mockRejectedValue("database: locked");
      await renderHome();

      expect(screen.getByRole("alert")).toHaveTextContent("Could not load the cost settings: database: locked");
      type("TCP");
      fireEvent.click(learnButton());
      expect(await screen.findByText("Reading course-9")).toBeInTheDocument();
    });

    it("shows the month-to-date spend, with no warning up to the warning level", async () => {
      vi.mocked(monthToDateSpend).mockResolvedValue(100);
      await renderHome();

      expect(screen.getByText("This month: $100.00")).toBeInTheDocument();
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    });

    it("warns above the query box when the spend passes the warning level, and still learns", async () => {
      vi.mocked(monthToDateSpend).mockResolvedValue(100.01);
      await renderHome();

      const banner = screen.getByRole("status");
      expect(banner).toHaveTextContent("This month's spend is above your warning level of $100.00.");
      expect(banner.compareDocumentPosition(queryBox())).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      type("TCP");
      fireEvent.click(learnButton());
      expect(await screen.findByText("Reading course-9")).toBeInTheDocument();
    });

    it("reports a spend that cannot be read and still learns", async () => {
      vi.mocked(monthToDateSpend).mockRejectedValue("no database");
      await renderHome();

      expect(screen.getByRole("alert")).toHaveTextContent("Could not load this month's spend: no database");
      type("TCP");
      expect(learnButton()).toBeEnabled();
    });
  });

  it("links to Review with the number of due cards", async () => {
    vi.mocked(countDueCards).mockResolvedValue(7);
    await renderHome();
    expect(screen.getByRole("link", { name: "Due for review (7)" })).toHaveAttribute("href", "/review");
  });

  it("hides the due count when nothing is due", async () => {
    await renderHome();
    expect(screen.queryByText(/Due for review/)).not.toBeInTheDocument();
  });
});
