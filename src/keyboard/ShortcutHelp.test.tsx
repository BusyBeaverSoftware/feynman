import { fireEvent, render, screen, within } from "@testing-library/react";
import { StrictMode, useState } from "react";
import { describe, expect, it } from "vitest";
import { ShortcutHelp } from "./ShortcutHelp";
import { SHORTCUTS } from "./shortcuts";

function Opener() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
        }}
      >
        Open
      </button>
      {open && (
        <ShortcutHelp
          onClose={() => {
            setOpen(false);
          }}
        />
      )}
    </>
  );
}

function openHelp() {
  render(<Opener />, { wrapper: StrictMode });
  const opener = screen.getByRole("button", { name: "Open" });
  opener.focus();
  fireEvent.click(opener);
  return { opener, dialog: screen.getByRole("dialog", { name: "Keyboard shortcuts" }) };
}

describe("ShortcutHelp", () => {
  it("lists exactly the entries of the table", () => {
    const { dialog } = openHelp();
    const [, ...rows] = within(dialog).getAllByRole("row"); // after the header

    expect(rows).toHaveLength(SHORTCUTS.length);
    expect(
      rows.map((row) =>
        within(row)
          .getAllByRole("cell")
          .map((cell) => cell.textContent),
      ),
    ).toEqual(SHORTCUTS.map(({ label, description }) => [label, description]));
  });

  it("is modal and takes focus, which Tab does not move away", () => {
    const { dialog } = openHelp();
    const close = screen.getByRole("button", { name: "Close" });

    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(close).toHaveFocus();
    expect(fireEvent.keyDown(close, { key: "Tab" })).toBe(false);
    expect(close).toHaveFocus();
  });

  it.each([
    ["Escape", () => fireEvent.keyDown(screen.getByRole("button", { name: "Close" }), { key: "Escape" })],
    ["Close", () => fireEvent.click(screen.getByRole("button", { name: "Close" }))],
  ])("closes with %s and returns focus to where it was", (_name, close) => {
    const { opener } = openHelp();
    close();

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });
});
