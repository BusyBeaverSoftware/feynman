import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { hasSecret } from "./ipc/secrets";
import { getSettings } from "./ipc/settings";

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
});
