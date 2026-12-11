// The activity plugin contract (spec: Scope & Budget » Activity framework: shared base contract, DEC-29).
import type { z } from "zod";
import type { ComponentType } from "react";
import type { LabRuntimeHost, SandboxFactory } from "../../labs/host";

export type RichText = string; // CommonMark + GFM tables + KaTeX ($…$, $$…$$); raw HTML is stripped by the renderer
export type DepthLevel = 1 | 2 | 3 | 4 | 5;
export type Bloom = "remember" | "understand" | "apply" | "analyze" | "evaluate" | "create";

/** Fields every AI-generated activity carries. */
export interface ActivityContentBase<TType extends string> {
  type: TType;
  key: string; // [a-z0-9-]{1,40}, unique within the lesson; the app assigns activities.id (ULID)
  prompt: RichText;
  objectiveKeys: string[]; // ≥ 1; each must be an objective of the lesson
  difficulty: 1 | 2 | 3 | 4 | 5;
  bloom: Bloom;
  points: number; // integer, 1..20 (labs and projects 5..50)
  hints: RichText[]; // 0..3, revealed in order
  explanation: RichText; // shown after grading whatever the outcome
  estimatedSeconds: number; // 10..3600 (labs and projects up to 14400)
}

/** What the app stores around every learner response. */
export interface AttemptEnvelope<R> {
  activityId: string;
  attemptNumber: number; // 1-based; unlimited retries
  response: R;
  hintsUsed: number;
  confidence?: 1 | 2 | 3 | 4 | 5; // optional "how sure are you?" asked before submit when the setting is on
  startedAt: string; // ISO-8601
  submittedAt: string;
}

export type Outcome = "correct" | "partial" | "incorrect" | "ungraded" | "pending";
export interface ItemResult {
  itemKey: string;
  score: number;
  correct: boolean;
  feedback?: RichText;
}
export interface ReviewSeed {
  itemKey: string;
  front: RichText;
  back: RichText;
}

export interface GradeResult {
  rawScore: number; // 0..1 before hint penalty
  score: number; // 0..1 after hint penalty: rawScore × max(0.5, 1 − 0.15 × hintsUsed)
  outcome: Outcome; // correct if score ≥ 0.999; incorrect if rawScore = 0; partial otherwise;
  // ungraded for self-paced items; pending while an AI grade is in flight
  items?: ItemResult[]; // per-blank / per-pair / per-test detail
  feedback: RichText;
  grader: "deterministic" | "ai" | "runtime" | "self";
  graderModel?: string; // set when grader = 'ai'
  misconceptions?: string[]; // from an AI grade; stored with the result for adaptive suggestions
  overriddenByLearner?: boolean;
  canDispute?: boolean; // offer Disagree for a grade that did not come from the AI
  reviewSeeds: ReviewSeed[]; // cards to add to spaced review (empty for non-reviewable types)
}

export interface ValidationIssue {
  path: string;
  message: string;
}

export type { LabRuntimeHost };

export interface GradeContext {
  aiGrade(req: AiGradeRequest): Promise<AiGradeResponse>; // Tauri command grade_with_ai, grader role
  labs: LabRuntimeHost; // runtime graders only
  online: boolean;
  /** Text of a stored file for the grader; `null` when it is too large or not UTF-8. Optional so other plugins' test contexts need not change. */
  readMediaText?(mediaId: string): Promise<string | null>;
}

export interface AiGradeRequest {
  activityType: string;
  prompt: RichText;
  rubric: { key: string; criterion: string; points: number }[];
  referenceAnswer?: RichText;
  learnerAnswer: string;
}
export interface AiGradeResponse {
  criteria: { key: string; level: "met" | "partial" | "not-met"; comment: string }[];
  overallFeedback: RichText;
  misconceptions: string[]; // ≤ 3, fed into adaptive suggestions
  model?: string; // the model that graded, added by the backend
}

/** What `runtimeValidate` may use to run an activity's code. */
export interface RuntimeValidationEnv {
  createSandbox: SandboxFactory;
}

/** The UI contract every activity view implements. */
export interface ActivityViewProps<C, R> {
  content: C;
  response: R;
  mode: "answering" | "graded" | "review" | "readonly";
  result?: GradeResult;
  busy: boolean; // grading in flight: inputs disabled
  onChange(next: R): void; // must only be called with a response that passes responseSchema
  /** Opens the backend's file dialog for this activity; `null` when cancelled. Set by ActivityCard when the screen supplies it. */
  pickFile?: () => Promise<{ mediaId: string; name: string } | null>;
  /** Runs the learner's code in the lab sandbox. Set by ActivityCard; optional so other Views' tests need not change. */
  labs?: LabRuntimeHost;
  /** The `rawScore` of every graded attempt at this activity, oldest first. Set by ActivityCard. */
  history?: { gradedRawScores: number[] };
}

/** Props of a plugin's own self-grading area, shown by ActivityCard after Disagree. */
export interface SelfGradeViewProps<C, R> {
  content: C;
  response: R; // the learner's marks so far, as seeded by `start` and changed by `onChange`
  result: GradeResult; // the grade being disputed
  onChange: (next: R) => void;
}

/** An optional replacement for the generic three-way choice after Disagree. */
export interface SelfGradeSupport<C, R> {
  View: ComponentType<SelfGradeViewProps<C, R>>;
  /** The marks to begin with, from the answer and the grade being disputed. */
  start(content: C, response: R, result: GradeResult): R;
  /** The learner's grade, or undefined while the marks are incomplete. */
  score(content: C, response: R): { rawScore: number; items?: ItemResult[]; feedback: RichText } | undefined;
}

/** The plugin contract. */
export interface ActivityPlugin<C extends ActivityContentBase<string>, R> {
  type: C["type"];
  schemaVersion: number; // bump on any breaking change to C or R; provide migrate()
  displayName: string;
  contentSchema: z.ZodType<C>; // what the AI generates
  responseSchema: z.ZodType<R>; // what the learner produces
  grading: "deterministic" | "ai" | "runtime" | "self";
  gradesOffline: boolean; // false when grading needs the network (AI graders)
  minDepth: DepthLevel;
  reviewable: boolean; // produces reviewSeeds
  savesDrafts?: boolean; // ActivityCard offers Save draft while answering
  generationGuide: string; // ≤ 1,200 chars: when to use this type and how to write it well; injected into prompts
  validate(content: C): ValidationIssue[]; // semantic checks the schema cannot express
  /** Checks that need to run the content's code. Called only on content that `validate` accepts. */
  runtimeValidate?(content: C, env: RuntimeValidationEnv): Promise<ValidationIssue[]>;
  initialResponse(content: C): R;
  /** The response "Try again" starts from; without it, `initialResponse`. */
  retryResponse?(content: C, last: R): R;
  canSubmit(content: C, response: R): boolean;
  grade(content: C, response: R, hintsUsed: number, ctx: GradeContext): Promise<GradeResult>;
  View: ComponentType<ActivityViewProps<C, R>>;
  selfGrade?: SelfGradeSupport<C, R>; // when set, ActivityCard shows this after Disagree instead of the generic choice
  migrate?(stored: unknown, fromVersion: number): C;
}
