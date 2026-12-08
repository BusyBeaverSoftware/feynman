// The checks every activity plugin must pass (spec: Tooling » Test strategy). Used by tests only.
import { zodToStructuredOutputSchema } from "../../../scripts/gen-schemas";
import { findDisallowedKeywords } from "../../../scripts/schema-allowlist";
import type { AnyActivityPlugin } from "../registry";

const MAX_GUIDE_CHARS = 1200;

/** Returns what is wrong with the plugin; an empty list means it honours the contract. */
export function checkPlugin(plugin: AnyActivityPlugin, validFixture: unknown, invalidFixture: unknown): string[] {
  const problems: string[] = [];

  const valid = plugin.contentSchema.safeParse(validFixture);
  if (!valid.success) {
    problems.push(`valid fixture does not parse: ${valid.error.message}`);
  } else {
    if (valid.data.type !== plugin.type) {
      problems.push(`valid fixture has type "${valid.data.type}", expected "${plugin.type}"`);
    }
    for (const issue of plugin.validate(valid.data)) {
      problems.push(`validate() rejects the valid fixture at ${issue.path}: ${issue.message}`);
    }
  }

  const invalid = plugin.contentSchema.safeParse(invalidFixture);
  if (!invalid.success) {
    problems.push(`invalid fixture does not parse: ${invalid.error.message}`);
  } else if (plugin.validate(invalid.data).length === 0) {
    problems.push("validate() accepts the invalid fixture");
  }

  if (plugin.generationGuide.length > MAX_GUIDE_CHARS) {
    problems.push(`generationGuide is longer than ${String(MAX_GUIDE_CHARS)} characters`);
  }

  for (const pointer of findDisallowedKeywords(zodToStructuredOutputSchema(plugin.contentSchema))) {
    problems.push(`JSON Schema uses a keyword outside the allow-list at ${pointer}`);
  }

  return problems;
}
