import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ActivityViewProps } from "../core/types";
import validFixture from "./fixtures/project.json";
import { projectPlugin } from "./index";
import { projectContentSchema, projectResponseSchema, type ProjectContent, type ProjectResponse } from "./schema";
import { ProjectView } from "./View";

const content = projectContentSchema.parse(validFixture);
const empty: ProjectResponse = { deliverables: {} };

function view(props: Partial<ActivityViewProps<ProjectContent, ProjectResponse>> = {}) {
  return <ProjectView content={content} response={empty} mode="answering" busy={false} onChange={vi.fn()} {...props} />;
}

describe("ProjectView", () => {
  it("shows the brief, the milestones and an editor per deliverable", () => {
    render(view());
    expect(screen.getByText(/Design a monthly budget/)).toBeInTheDocument();
    expect(screen.getAllByRole("checkbox").map((c) => c.closest("label")?.textContent.trim())).toEqual([
      "List your income",
      "List your costs",
      "Check the balance",
    ]);
    expect(screen.getByRole("textbox", { name: "A written budget plan" })).toBeInTheDocument();
    const code = screen.getByRole("textbox", { name: "A script that totals the budget" });
    expect(code).toHaveStyle({ fontFamily: "monospace" });
    expect(screen.getByRole("textbox", { name: "Language" })).toBeInTheDocument();
  });
  it("ticking a milestone does not call onChange", () => {
    const onChange = vi.fn();
    render(view({ onChange }));
    fireEvent.click(screen.getByRole("checkbox", { name: "List your income" }));
    expect(screen.getByRole("checkbox", { name: "List your income" })).toBeChecked();
    expect(onChange).not.toHaveBeenCalled();
  });
  it("reports responses that parse", () => {
    const onChange = vi.fn();
    render(view({ onChange }));
    fireEvent.change(screen.getByRole("textbox", { name: "A written budget plan" }), { target: { value: "Plan" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Language" }), { target: { value: "python" } });
    fireEvent.change(screen.getByRole("textbox", { name: "A script that totals the budget" }), {
      target: { value: "x = 1" },
    });
    expect(onChange).toHaveBeenNthCalledWith(1, { deliverables: { plan: { text: "Plan" } } });
    expect(onChange).toHaveBeenNthCalledWith(2, {
      deliverables: { calc: { code: { language: "python", content: "" } } },
    });
    for (const [next] of onChange.mock.calls as [unknown][]) {
      expect(projectResponseSchema.safeParse(next).success).toBe(true);
    }
  });
  it("disables inputs while busy or not answering, but not the milestones", () => {
    const { rerender } = render(view({ busy: true }));
    for (const box of screen.getAllByRole("textbox")) expect(box).toBeDisabled();
    rerender(view({ mode: "graded" }));
    for (const box of screen.getAllByRole("textbox")) expect(box).toBeDisabled();
  });
  describe("a file deliverable", () => {
    const withFile = { ...content, deliverables: [{ key: "doc", description: "A file", kind: "file" as const }] };
    const choose = () => screen.getByRole("button", { name: "Choose file…" });

    it("reports the picked file through onChange and shows its name", async () => {
      const onChange = vi.fn();
      const pickFile = vi.fn().mockResolvedValue({ mediaId: "m1", name: "notes.txt" });
      render(view({ content: withFile, onChange, pickFile }));
      fireEvent.click(choose());
      await waitFor(() => {
        expect(onChange).toHaveBeenCalledWith({
          deliverables: { doc: { file: { name: "notes.txt", mediaId: "m1" } } },
        });
      });
      expect(projectResponseSchema.safeParse(onChange.mock.calls[0]?.[0]).success).toBe(true);
    });
    it("shows the chosen file name", () => {
      const response = { deliverables: { doc: { file: { name: "notes.txt", mediaId: "m1" } } } };
      render(view({ content: withFile, response, pickFile: vi.fn() }));
      expect(screen.getByText("notes.txt")).toBeInTheDocument();
    });
    it("changes nothing when the dialog is cancelled", async () => {
      const onChange = vi.fn();
      const pickFile = vi.fn().mockResolvedValue(null);
      render(view({ content: withFile, onChange, pickFile }));
      fireEvent.click(choose());
      await waitFor(() => {
        expect(pickFile).toHaveBeenCalled();
      });
      expect(onChange).not.toHaveBeenCalled();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
    it("shows the message of a rejected pick", async () => {
      const pickFile = vi.fn().mockRejectedValue(new Error("the file is larger than the limit of 100 MB"));
      render(view({ content: withFile, pickFile }));
      fireEvent.click(choose());
      expect(await screen.findByRole("alert")).toHaveTextContent("larger than the limit of 100 MB");
    });
    it("is disabled without a picker, while busy and when not answering", () => {
      const { rerender } = render(view({ content: withFile }));
      expect(choose()).toBeDisabled();
      rerender(view({ content: withFile, pickFile: vi.fn(), busy: true }));
      expect(choose()).toBeDisabled();
      rerender(view({ content: withFile, pickFile: vi.fn(), mode: "graded" }));
      expect(choose()).toBeDisabled();
      rerender(view({ content: withFile, pickFile: vi.fn() }));
      expect(choose()).toBeEnabled();
    });
  });
});

describe("projectPlugin.canSubmit", () => {
  const filled: ProjectResponse = {
    deliverables: { plan: { text: "Plan" }, calc: { code: { language: "", content: "x" } } },
  };
  it("needs every text and code deliverable non-blank", () => {
    expect(projectPlugin.canSubmit(content, { deliverables: {} })).toBe(false);
    expect(projectPlugin.canSubmit(content, filled)).toBe(true);
    expect(projectPlugin.canSubmit(content, { deliverables: { ...filled.deliverables, plan: { text: "  \n" } } })).toBe(
      false,
    );
    expect(
      projectPlugin.canSubmit(content, {
        deliverables: { ...filled.deliverables, calc: { code: { language: "ts", content: " " } } },
      }),
    ).toBe(false);
  });
});

describe("projectPlugin.canSubmit with a file deliverable", () => {
  const withFile = { ...content, deliverables: [{ key: "doc", description: "A file", kind: "file" as const }] };
  it("needs the file", () => {
    expect(projectPlugin.canSubmit(withFile, { deliverables: {} })).toBe(false);
    expect(
      projectPlugin.canSubmit(withFile, { deliverables: { doc: { file: { name: "a.txt", mediaId: "m" } } } }),
    ).toBe(true);
  });
});
