// The Zod fields every activity's content shares (ActivityContentBase in ./types.ts), except `type`.
import { z } from "zod";

export const baseContentShape = {
  key: z.string().regex(/^[a-z0-9-]{1,40}$/),
  prompt: z.string(),
  objectiveKeys: z.array(z.string()).min(1),
  difficulty: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]),
  bloom: z.enum(["remember", "understand", "apply", "analyze", "evaluate", "create"]),
  points: z.number().int().min(1).max(20),
  hints: z.array(z.string()).max(3),
  explanation: z.string(),
  estimatedSeconds: z.number().int().min(10).max(3600),
};
