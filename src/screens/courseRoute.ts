import type { DepthLevel } from "../activities/core/types";

/** Where a course is read: a depth-1 answer has its own screen, every other depth is a course. */
export function courseRoute(courseId: string, depth: DepthLevel): string {
  return depth === 1 ? `/answer/${courseId}` : `/course/${courseId}`;
}
