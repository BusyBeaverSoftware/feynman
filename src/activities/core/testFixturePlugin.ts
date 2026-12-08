// A minimal plugin for tests of the activity framework. It is deliberately not in ACTIVITY_PLUGINS.
import { createElement, type ChangeEvent } from "react";
import { z } from "zod";
import { gradeFixture } from "./fixture/grade";
import type { ActivityPlugin, ActivityViewProps } from "./types";

const contentSchema = z.object({
  type: z.literal("fixture"),
  key: z.string().regex(/^[a-z0-9-]{1,40}$/),
  prompt: z.string(),
  objectiveKeys: z.array(z.string()).min(1),
  difficulty: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]),
  bloom: z.enum(["remember", "understand", "apply", "analyze", "evaluate", "create"]),
  points: z.number().int().min(1).max(20),
  hints: z.array(z.string()).max(3),
  explanation: z.string(),
  estimatedSeconds: z.number().int().min(10).max(3600),
  answer: z.string(),
});
const responseSchema = z.object({ text: z.string() });

export type FixtureContent = z.infer<typeof contentSchema>;
export type FixtureResponse = z.infer<typeof responseSchema>;

function FixtureView(props: ActivityViewProps<FixtureContent, FixtureResponse>) {
  return createElement(
    "label",
    null,
    "Answer ",
    createElement("input", {
      type: "text",
      value: props.response.text,
      disabled: props.busy || props.mode !== "answering",
      onChange: (event: ChangeEvent<HTMLInputElement>) => {
        props.onChange({ text: event.target.value });
      },
    }),
  );
}

export const fixturePlugin: ActivityPlugin<FixtureContent, FixtureResponse> = {
  type: "fixture",
  schemaVersion: 1,
  displayName: "Fixture",
  contentSchema,
  responseSchema,
  grading: "deterministic",
  gradesOffline: true,
  minDepth: 2,
  reviewable: false,
  generationGuide: "Test fixture only. Ask for one exact word or phrase.",
  validate: (content) => (content.answer === "" ? [{ path: "answer", message: "The answer must not be empty." }] : []),
  initialResponse: () => ({ text: "" }),
  canSubmit: (_content, response) => response.text.trim() !== "",
  grade: (content, response, hintsUsed) => Promise.resolve(gradeFixture(content, response, hintsUsed)),
  View: FixtureView,
};

export const fixtureContent: FixtureContent = {
  type: "fixture",
  key: "capital-of-france",
  prompt: "What is the capital of France?",
  objectiveKeys: ["name-capitals"],
  difficulty: 1,
  bloom: "remember",
  points: 1,
  hints: ["It is on the Seine.", "It starts with P."],
  explanation: "Paris is the capital of France.",
  estimatedSeconds: 30,
  answer: "Paris",
};

/** Parses with the content schema, but validate() rejects it. */
export const fixtureInvalidContent: FixtureContent = { ...fixtureContent, answer: "" };
