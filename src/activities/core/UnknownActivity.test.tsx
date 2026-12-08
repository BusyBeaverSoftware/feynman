import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { UnknownActivity } from "./UnknownActivity";

describe("UnknownActivity", () => {
  it("shows the prompt, the explanation and why the activity cannot be answered", () => {
    render(<UnknownActivity prompt="What is a monad?" explanation="A monoid in a category of endofunctors." />);

    expect(screen.getByText("What is a monad?")).toBeInTheDocument();
    expect(screen.getByText("A monoid in a category of endofunctors.")).toBeInTheDocument();
    expect(screen.getByText("This activity type is not supported by this version of Feynman.")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("renders RichText as literal text, keeping line breaks", () => {
    render(<UnknownActivity prompt={"<b>first</b>\nsecond"} explanation="" />);

    const prompt = screen.getByText(/<b>first<\/b>/);
    expect(prompt.textContent).toBe("<b>first</b>\nsecond");
    expect(prompt).toHaveStyle({ whiteSpace: "pre-wrap" });
  });
});
