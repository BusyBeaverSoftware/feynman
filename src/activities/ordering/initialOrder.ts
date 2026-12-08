// The order the items start in: seeded by the activity's key, and never already solved.
import { seededShuffle } from "../core/shuffle";
import type { OrderingContent } from "./schema";

export function initialOrder(
  content: OrderingContent,
  shuffle: (keys: readonly string[], seed: string) => string[] = seededShuffle,
): string[] {
  const correct = content.items.map((item) => item.key);
  const shuffled = shuffle(correct, content.key);
  // A rotation of three or more distinct keys is never the order it started from.
  const solved = shuffled.every((key, index) => key === correct[index]);
  return solved ? [...shuffled.slice(1), ...shuffled.slice(0, 1)] : shuffled;
}
