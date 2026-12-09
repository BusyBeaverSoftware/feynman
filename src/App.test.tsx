import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { estimateCost, monthToDateSpend } from "./ipc/cost";
import { getCourse, listCourses, listRecentCourses } from "./ipc/db";
import { onProgress } from "./ipc/gen";
import { onMediaUpdated } from "./ipc/media";
import { countDueCards, listReviewSession } from "./ipc/review";
import { hasSecret } from "./ipc/secrets";
import { getSettings } from "./ipc/settings";
import { SHORTCUTS } from "./keyboard/shortcuts";

vi.mock("./ipc/cost");
vi.mock("./ipc/db");
vi.mock("./ipc/gen");
vi.mock("./ipc/media");
vi.mock("./ipc/review");
vi.mock("./ipc/secrets");
vi.mock("./ipc/settings");

describe("App shell", () => {
  beforeEach(() => {
    window.location.hash = "";
    vi.mocked(hasSecret).mockResolvedValue(true);
    vi.mocked(listRecentCourses).mockResolvedValue([]);
    vi.mocked(estimateCost).mockResolvedValue(0.2);
    vi.mocked(monthToDateSpend).mockResolvedValue(0);
    vi.mocked(listCourses).mockResolvedValue([]);
    vi.mocked(countDueCards).mockResolvedValue(0);
    vi.mocked(listReviewSession).mockResolvedValue([]);
    // Left loading: this test is about the routes.
    vi.mocked(getSettings).mockReturnValue(new Promise(() => undefined));
  });

  it("renders the product name as the page heading", () => {
    render(<App />);
    expect(screen.getByRole("heading", { level: 1, name: "Feynman" })).toBeInTheDocument();
  });

  it("navigates to Settings and back", async () => {
    render(<App />);

    fireEvent.click(screen.getByRole("link", { name: "Settings" }));
    expect(await screen.findAllByText("Set")).toHaveLength(3);
    expect(screen.getByRole("heading", { level: 1, name: "Settings" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("link", { name: "Home" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Feynman" })).toBeInTheDocument();
  });

  it("opens the Library from the rail", async () => {
    render(<App />);
    const link = screen.getByRole("link", { name: "Library" });
    expect(link).toHaveAttribute("href", "#/library");

    fireEvent.click(link);
    expect(await screen.findByRole("heading", { level: 1, name: "Library" })).toBeInTheDocument();
    expect(await screen.findByText("Your courses will appear here")).toBeInTheDocument();
  });

  it("has a left rail naming the screens, marking the current one", () => {
    render(<App />);
    const links = within(screen.getByRole("navigation", { name: "Main" })).getAllByRole("link");

    expect(links).toEqual(
      ["Home", "Library", "Review", "Progress", "Settings"].map((name) => screen.getByRole("link", { name })),
    );
    expect(links[0]).toHaveAttribute("aria-current", "page");
    expect(links[1]).not.toHaveAttribute("aria-current");
    expect(links[2]).not.toHaveAttribute("aria-current");
  });

  it("lets Tab reach the rail, query, depth, Learn and the recent list in that order", async () => {
    vi.mocked(listRecentCourses).mockResolvedValue([
      {
        id: "course-1",
        query: "TCP",
        depth: 3,
        title: "Congestion control",
        status: "ready",
        planJson: null,
        reviewEnabled: false,
        createdAt: "2026-01-01T00:00:00.000Z",
        lastOpenedAt: null,
      },
    ]);
    const { container } = render(<App />);
    const order = [
      screen.getByRole("link", { name: "Home" }),
      screen.getByRole("link", { name: "Library" }),
      screen.getByRole("link", { name: "Review" }),
      screen.getByRole("link", { name: "Settings" }),
      screen.getByRole("textbox", { name: "What do you want to learn?" }),
      screen.getByRole("radio", { name: "Explainer" }),
      screen.getByRole("radio", { name: "Lesson" }),
      screen.getByRole("button", { name: "Learn" }),
      await screen.findByRole("link", { name: "Congestion control" }),
    ];

    // With no positive tabIndex, Tab follows the DOM order.
    expect(container.querySelectorAll('[tabindex]:not([tabindex="0"]):not([tabindex="-1"])')).toHaveLength(0);
    for (const [index, element] of order.slice(1).entries()) {
      expect(order[index]?.compareDocumentPosition(element)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(element).not.toHaveAttribute("tabindex", "-1");
    }
  });

  it.each(["#/course/course-1", "#/course/course-1/lesson-1"])("opens the lesson reader at %s", async (hash) => {
    vi.mocked(onProgress).mockResolvedValue(() => undefined);
    vi.mocked(onMediaUpdated).mockResolvedValue(() => undefined);
    vi.mocked(getCourse).mockReturnValue(new Promise(() => undefined));
    window.location.hash = hash;
    render(<App />);

    expect(await screen.findByText("Opening the course…")).toBeInTheDocument();
    expect(getCourse).toHaveBeenCalledWith("course-1");
  });

  it("opens the shortcut help with ?, and Escape returns focus to where it was", () => {
    render(<App />);
    const settings = screen.getByRole("link", { name: "Settings" });
    settings.focus();
    fireEvent.keyDown(settings, { key: "?", shiftKey: true });

    const dialog = screen.getByRole("dialog", { name: "Keyboard shortcuts" });
    expect(within(dialog).getAllByRole("row")).toHaveLength(SHORTCUTS.length + 1); // and the header

    fireEvent.keyDown(screen.getByRole("button", { name: "Close" }), { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(settings).toHaveFocus();
  });

  it("does not open the shortcut help while the learner is typing", () => {
    render(<App />);
    fireEvent.keyDown(screen.getByRole("textbox", { name: "What do you want to learn?" }), { key: "?" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it.each(["", "#/settings", "#/course/course-1"])("focuses the query box on Ctrl+K from %j", async (hash) => {
    vi.mocked(onProgress).mockResolvedValue(() => undefined);
    vi.mocked(onMediaUpdated).mockResolvedValue(() => undefined);
    vi.mocked(getCourse).mockReturnValue(new Promise(() => undefined));
    window.location.hash = hash;
    render(<App />);
    const queryBox = () => screen.getByRole("textbox", { name: "What do you want to learn?" });

    expect(fireEvent.keyDown(document.body, { key: "k", ctrlKey: true })).toBe(false);
    await waitFor(() => {
      expect(queryBox()).toHaveFocus();
    });

    // And again, once focus has moved on.
    screen.getByRole("link", { name: "Settings" }).focus();
    fireEvent.keyDown(document.body, { key: "k", ctrlKey: true });
    await waitFor(() => {
      expect(queryBox()).toHaveFocus();
    });
  });

  it.each(["", "#/settings", "#/course/course-1"])("opens Review on Ctrl+R from %j, without a reload", async (hash) => {
    vi.mocked(onProgress).mockResolvedValue(() => undefined);
    vi.mocked(onMediaUpdated).mockResolvedValue(() => undefined);
    vi.mocked(getCourse).mockReturnValue(new Promise(() => undefined));
    window.location.hash = hash;
    render(<App />);

    // preventDefault is what keeps the webview from reloading.
    expect(fireEvent.keyDown(document.body, { key: "r", ctrlKey: true })).toBe(false);
    expect(await screen.findByText("Nothing is due for review.")).toBeInTheDocument();
  });

  it("has a Review entry in the rail", async () => {
    render(<App />);
    fireEvent.click(screen.getByRole("link", { name: /Review/ }));
    expect(await screen.findByRole("heading", { level: 1, name: "Review" })).toBeInTheDocument();
  });
});
