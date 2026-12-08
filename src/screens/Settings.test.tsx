import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { hasSecret, setSecret } from "../ipc/secrets";
import { Settings } from "./Settings";

vi.mock("../ipc/secrets");

const INPUT_LABEL = "Anthropic API key";

async function enterAndSave(value: string) {
  fireEvent.change(await screen.findByLabelText(INPUT_LABEL), { target: { value } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
}

describe("Settings", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(hasSecret).mockResolvedValue(false);
    vi.mocked(setSecret).mockResolvedValue();
  });

  it("asks for the key in a password field when none is stored", async () => {
    render(<Settings />);

    const input = await screen.findByLabelText(INPUT_LABEL);
    expect(input).toHaveAttribute("type", "password");
    expect(input).toHaveAttribute("autocomplete", "off");
    expect(screen.queryByText("Key set")).not.toBeInTheDocument();
    expect(hasSecret).toHaveBeenCalledWith("anthropic");
  });

  it("saves the key, then shows only 'Key set'", async () => {
    vi.mocked(hasSecret).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const { container } = render(<Settings />);

    await enterAndSave("test-value");

    expect(await screen.findByText("Key set")).toBeInTheDocument();
    expect(setSecret).toHaveBeenCalledWith("anthropic", "test-value");
    expect(screen.queryByLabelText(INPUT_LABEL)).not.toBeInTheDocument();
    expect(container.querySelector("input")).toBeNull();
    expect(container.innerHTML).not.toContain("test-value");
  });

  it("shows no input when a key is already stored", async () => {
    vi.mocked(hasSecret).mockResolvedValue(true);
    const { container } = render(<Settings />);

    expect(await screen.findByText("Key set")).toBeInTheDocument();
    expect(container.querySelector("input")).toBeNull();
  });

  it("shows an error and keeps the field when saving fails", async () => {
    vi.mocked(setSecret).mockRejectedValue("the value is empty");
    render(<Settings />);

    await enterAndSave("   ");

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not save the key: the value is empty");
    expect(screen.getByLabelText(INPUT_LABEL)).toBeInTheDocument();
    expect(screen.queryByText("Key set")).not.toBeInTheDocument();
  });

  it("shows an error when the keyring cannot be read", async () => {
    vi.mocked(hasSecret).mockRejectedValue("keyring: unavailable");
    render(<Settings />);

    expect(await screen.findByRole("alert")).toHaveTextContent("keyring: unavailable");
    expect(screen.queryByLabelText(INPUT_LABEL)).not.toBeInTheDocument();
  });
});
