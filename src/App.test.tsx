import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { getCourse } from "./ipc/db";
import { onProgress } from "./ipc/gen";
import { hasSecret } from "./ipc/secrets";
import { getSettings } from "./ipc/settings";

vi.mock("./ipc/db");
vi.mock("./ipc/gen");
vi.mock("./ipc/secrets");
vi.mock("./ipc/settings");

describe("App shell", () => {
  beforeEach(() => {
    window.location.hash = "";
    vi.mocked(hasSecret).mockResolvedValue(true);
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

  it.each(["#/course/course-1", "#/course/course-1/lesson-1"])("opens the lesson reader at %s", async (hash) => {
    vi.mocked(onProgress).mockResolvedValue(() => undefined);
    vi.mocked(getCourse).mockReturnValue(new Promise(() => undefined));
    window.location.hash = hash;
    render(<App />);

    expect(await screen.findByText("Opening the course…")).toBeInTheDocument();
    expect(getCourse).toHaveBeenCalledWith("course-1");
  });
});
