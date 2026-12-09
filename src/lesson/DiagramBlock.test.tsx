// Mermaid is mocked: jsdom cannot lay out SVG.
import { render, screen } from "@testing-library/react";
import mermaid from "mermaid";
import { StrictMode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DiagramBlock } from "./DiagramBlock";
import { LessonView } from "./LessonView";
import type { Lesson } from "./schema";

vi.mock("mermaid", () => ({ default: { initialize: vi.fn(), parse: vi.fn(), render: vi.fn() } }));

const source = "flowchart LR\n  A --> B";
const caption = "A leads to **B**";
const drawn = (svg: string) => ({ svg, diagramType: "flowchart" });

beforeEach(() => {
  vi.mocked(mermaid.parse).mockReset().mockResolvedValue({ diagramType: "flowchart", config: {} });
  vi.mocked(mermaid.render).mockReset().mockResolvedValue(drawn('<svg data-testid="drawn"><g></g></svg>'));
});

function show() {
  return render(<DiagramBlock mermaid={source} caption={caption} />, { wrapper: StrictMode });
}

describe("DiagramBlock", () => {
  it("shows the SVG in a figure with the caption as plain text", async () => {
    show();
    expect(screen.getByText("Drawing diagram…")).toBeInTheDocument();

    const svg = await screen.findByTestId("drawn");

    expect(svg.closest("figure")?.querySelector("figcaption")).toHaveTextContent(caption);
    expect(screen.getByRole("img", { name: caption })).toContainElement(svg);
    expect(screen.queryByText("Drawing diagram…")).not.toBeInTheDocument();
    expect(mermaid.initialize).toHaveBeenCalledExactlyOnceWith({
      startOnLoad: false,
      securityLevel: "strict",
      suppressErrorRendering: true,
    });
    expect(mermaid.render).toHaveBeenCalledWith(expect.stringMatching(/^diagram-[a-zA-Z0-9_-]+$/), source);
  });

  it("takes the address out of a diagram's links", async () => {
    vi.mocked(mermaid.render).mockResolvedValue(
      drawn(
        '<svg><a href="https://example.com/a"><text>one</text></a><a xlink:href="https://example.com/b"></a></svg>',
      ),
    );
    const { container } = show();

    await screen.findByRole("img");

    expect(container.querySelectorAll("a")).toHaveLength(2);
    expect(container.innerHTML).not.toContain("https://example.com");
    expect(container).toHaveTextContent("one");
  });

  it.each(["parse", "render"] as const)("shows the source, collapsed, when %s fails", async (step) => {
    vi.mocked(mermaid[step]).mockRejectedValue(new Error("Parse error"));
    const { container } = show();

    const summary = await screen.findByText("Diagram source");

    const details = summary.closest("details");
    expect(details).not.toHaveAttribute("open");
    expect(details?.querySelector("pre")?.textContent).toBe(source);
    expect(container.querySelector("figure > figcaption")).toHaveTextContent(caption);
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("does not fail the lesson around a diagram that cannot be drawn", async () => {
    vi.mocked(mermaid.parse).mockRejectedValue(new Error("Parse error"));
    const lesson: Lesson = {
      title: "Lesson",
      objectives: [],
      summary: "",
      blocks: [
        { kind: "text", markdown: "Before the diagram.", narrate: false },
        { kind: "diagram", mermaid: source, caption },
        { kind: "text", markdown: "After the diagram.", narrate: false },
      ],
    };
    render(
      <LessonView
        lesson={lesson}
        renderActivity={() => null}
        assessmentItem={() => undefined}
        media={new Map()}
        onRetryMedia={vi.fn()}
      />,
    );

    expect(await screen.findByText("Diagram source")).toBeInTheDocument();
    expect(screen.getByText("Before the diagram.")).toBeInTheDocument();
    expect(screen.getByText("After the diagram.")).toBeInTheDocument();
  });
});
