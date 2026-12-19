// Every activity type the app knows. Adding a type is one line in ACTIVITY_PLUGINS.
import { categorizePlugin } from "./categorize";
import { codeLabPlugin } from "./code_lab";
import type { ActivityContentBase, ActivityPlugin } from "./core/types";
import { fillBlankPlugin } from "./fill_blank";
import { flashcardsPlugin } from "./flashcards";
import { freeResponsePlugin } from "./free_response";
import { matchingPlugin } from "./matching";
import { mcqPlugin } from "./mcq";
import { orderingPlugin } from "./ordering";
import { projectPlugin } from "./project";
import { shortAnswerPlugin } from "./short_answer";
import { simulationLabPlugin } from "./simulation_lab";
import { teachBackPlugin } from "./teach_back";

export type AnyActivityPlugin = ActivityPlugin<ActivityContentBase<string>, unknown>;

/**
 * Erases a plugin's content and response types so plugins of different types can share one array.
 * View's props make the types otherwise incompatible, so this is the one cast that allows it.
 */
export function definePlugin<C extends ActivityContentBase<string>, R>(p: ActivityPlugin<C, R>): AnyActivityPlugin {
  return p as unknown as AnyActivityPlugin;
}

export const ACTIVITY_PLUGINS: readonly AnyActivityPlugin[] = [
  definePlugin(mcqPlugin),
  definePlugin(shortAnswerPlugin),
  definePlugin(flashcardsPlugin),
  definePlugin(fillBlankPlugin),
  definePlugin(categorizePlugin),
  definePlugin(matchingPlugin),
  definePlugin(orderingPlugin),
  definePlugin(teachBackPlugin),
  definePlugin(freeResponsePlugin),
  definePlugin(simulationLabPlugin),
  definePlugin(codeLabPlugin),
  definePlugin(projectPlugin),
];

export function getPlugin(type: string): AnyActivityPlugin | undefined {
  return ACTIVITY_PLUGINS.find((plugin) => plugin.type === type);
}
