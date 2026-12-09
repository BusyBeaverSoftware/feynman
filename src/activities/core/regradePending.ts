// Grades again the attempts that were stored as `pending` (an AI grade asked for offline), on a launch with a
// connection (spec: Scope & Budget » Activity: teach-back).
import { listPendingAttempts, updateAttemptResult } from "../../ipc/db";
import { createGradeContext } from "../../ipc/grading";
import { getPlugin, type AnyActivityPlugin } from "../registry";
import type { ActivityContentBase, GradeContext, GradeResult } from "./types";

interface RegradeDeps {
  listPendingAttempts: typeof listPendingAttempts;
  updateAttemptResult: typeof updateAttemptResult;
  createGradeContext: () => GradeContext;
  resolvePlugin: (type: string) => AnyActivityPlugin | undefined;
  online: () => boolean;
}

const DEFAULT_DEPS: RegradeDeps = {
  listPendingAttempts,
  updateAttemptResult,
  createGradeContext,
  resolvePlugin: getPlugin,
  online: () => navigator.onLine,
};

/**
 * Offline, does nothing. Online, grades each pending attempt with its plugin, one at a time, and stores the
 * result when it is no longer pending. An attempt that fails to grade stays as it is; the others go on.
 */
export async function regradePendingAttempts(deps: RegradeDeps = DEFAULT_DEPS): Promise<void> {
  if (!deps.online()) return;
  const pending = await deps.listPendingAttempts();
  if (pending.length === 0) return;
  const ctx = deps.createGradeContext();
  try {
    for (const { attempt, contentJson } of pending) {
      try {
        const type = (contentJson as Partial<ActivityContentBase<string>> | null)?.type;
        const plugin = typeof type === "string" ? deps.resolvePlugin(type) : undefined;
        if (!plugin) continue;
        const content = plugin.contentSchema.safeParse(contentJson);
        const response = plugin.responseSchema.safeParse(attempt.responseJson);
        if (!content.success || !response.success) continue;
        const result: GradeResult = await plugin.grade(content.data, response.data, attempt.hintsUsed, ctx);
        if (result.outcome === "pending") continue;
        await deps.updateAttemptResult(attempt.activityId, attempt.attemptNumber, {
          resultJson: result,
          score: result.score,
          outcome: result.outcome,
        });
      } catch (error) {
        console.error("a pending attempt could not be re-graded", error);
      }
    }
  } finally {
    ctx.labs.dispose();
  }
}
