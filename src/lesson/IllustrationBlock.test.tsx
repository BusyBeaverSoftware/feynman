import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { IllustrationBlock } from "./IllustrationBlock";

describe("IllustrationBlock", () => {
  it("shows the drawing as an image with its alt text, never inline, and the caption", () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle r="4"/></svg>';
    const { container } = render(<IllustrationBlock svg={svg} alt="A circle." caption="Note the radius." />);
    const image = screen.getByRole("img", { name: "A circle." });
    expect(image.getAttribute("src")).toMatch(/^data:image\/svg\+xml;charset=utf-8,/);
    expect(container.querySelector("svg")).toBeNull();
    expect(screen.getByText("Note the radius.")).toBeInTheDocument();
  });
});
