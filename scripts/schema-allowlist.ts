// The JSON Schema subset sent to Claude as structured output. It is strict on purpose: widen it only when a live
// call proves a keyword works.

export const ALLOWED_KEYWORDS: ReadonlySet<string> = new Set([
  "type",
  "properties",
  "required",
  "additionalProperties", // only `false`
  "items", // only a single schema, not the tuple form
  "enum",
  "const",
  "anyOf",
  "description",
  "title",
  "minItems", // only 0 or 1
]);

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isAllowedKeyword(keyword: string, value: unknown): boolean {
  if (!ALLOWED_KEYWORDS.has(keyword)) return false;
  if (keyword === "additionalProperties") return value === false;
  if (keyword === "items") return !Array.isArray(value);
  if (keyword === "minItems") return value === 0 || value === 1;
  return true;
}

const escapePointer = (segment: string) => segment.replaceAll("~", "~0").replaceAll("/", "~1");

/** JSON-pointer paths of every keyword the allow-list rejects. */
export function findDisallowedKeywords(schema: unknown): string[] {
  const found: string[] = [];

  const walk = (node: unknown, pointer: string) => {
    if (!isRecord(node)) {
      found.push(pointer); // a boolean or otherwise malformed subschema
      return;
    }
    for (const [keyword, value] of Object.entries(node)) {
      const path = `${pointer}/${escapePointer(keyword)}`;
      if (!isAllowedKeyword(keyword, value)) {
        found.push(path);
      } else if (keyword === "properties" && isRecord(value)) {
        // The keys here are property names, not keywords.
        for (const [name, child] of Object.entries(value)) walk(child, `${path}/${escapePointer(name)}`);
      } else if (keyword === "items") {
        walk(value, path);
      } else if (keyword === "anyOf" && Array.isArray(value)) {
        value.forEach((child, index) => {
          walk(child, `${path}/${String(index)}`);
        });
      }
    }
  };

  walk(schema, "");
  return found;
}
