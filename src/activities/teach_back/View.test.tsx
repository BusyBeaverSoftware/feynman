import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { stubLabHost } from "../../labs/testing";
import { ActivityCard } from "../core/ActivityCard";
import type { ActivityViewProps } from "../core/types";
import { definePlugin } from "../registry";
import validFixture from "./fixtures/teach_back.json";
import { teachBackPlugin } from "./index";
import { teachBackContentSchema, type TeachBackContent, type TeachBackResponse } from "./schema";
import { TeachBackView } from "./View";

const content: TeachBackContent = { ...teachBackContentSchema.parse(validFixture), wordRange: [3, 5] };

type Props = Partial<ActivityViewProps<TeachBackContent, TeachBackResponse>>;

function view(props: Props = {}) {
  return (
    <TeachBackView
      content={content}
      response={{ text: "" }}
      mode="answering"
      busy={false}
      onChange={vi.fn()}
      {...props}
    />
  );
}

const input = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Your explanation" });
const words = (count: number) => ({ text: " word\n".repeat(count) });
const warning = () => screen.queryByText(/Outside the suggested length/);

describe("TeachBackView", () => {
  it("labels a textarea and reports what is typed", () => {
    const onChange = vi.fn();
    render(view({ onChange }));
    expect(input().tagName).toBe("TEXTAREA");
    fireEvent.change(input(), { target: { value: "Leaves catch light." } });
    expect(onChange).toHaveBeenCalledWith({ text: "Leaves catch light." });
  });

  it("shows the audience and forbidden terms in a side panel, and never the ideas to cover", () => {
    const { container } = render(view());
    const panel = screen.getByRole("complementary");
    expect(panel).toHaveTextContent("Explain it to: a curious 12-year-old");
    expect(panel).toHaveTextContent("Avoid or define: chloroplast, ATP, light-dependent reaction");
    for (const idea of content.mustCover) expect(container).not.toHaveTextContent(idea);
  });

  it("leaves out the terms line when no term is forbidden", () => {
    render(view({ content: { ...content, forbiddenJargon: [] } }));
    expect(screen.queryByText(/Avoid or define/)).not.toBeInTheDocument();
  });

  it("counts words live against the range, warning outside it", () => {
    const { rerender } = render(view());
    expect(screen.getByText("0 words (aim for 3–5)")).toBeInTheDocument();
    expect(warning()).toBeInTheDocument();

    for (const [count, label, outside] of [
      [1, "1 word", true],
      [3, "3 words", false],
      [5, "5 words", false],
      [6, "6 words", true],
    ] as const) {
      rerender(view({ response: words(count) }));
      expect(screen.getByText(`${label} (aim for 3–5)`)).toBeInTheDocument();
      expect(warning() !== null).toBe(outside);
    }
  });

  it.each<Props>([{ busy: true }, { mode: "graded" }, { mode: "review" }, { mode: "readonly" }])(
    "is disabled with %j",
    (props) => {
      render(view(props));
      expect(input()).toBeDisabled();
    },
  );

  it("submits outside the word range, and shows a pending result offline", async () => {
    const aiGrade = vi.fn();
    const onAttempt = vi.fn();
    render(
      <ActivityCard
        activityId="activity-1"
        content={content}
        priorAttemptCount={0}
        gradeContext={{ aiGrade, labs: stubLabHost, online: false }}
        askConfidence={false}
        onAttempt={onAttempt}
        resolvePlugin={() => definePlugin(teachBackPlugin)}
      />,
    );
    const check = () => screen.getByRole("button", { name: "Check" });

    fireEvent.change(input(), { target: { value: "   " } });
    expect(check()).toBeDisabled();

    fireEvent.change(input(), { target: { value: "Light." } });
    await act(async () => {
      fireEvent.click(check());
      await Promise.resolve();
    });
    expect(onAttempt).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Grading")).toBeInTheDocument();
    expect(screen.getByText("Saved. It will be graded the next time Feynman is online.")).toBeInTheDocument();
    expect(aiGrade).not.toHaveBeenCalled();
  });
});
