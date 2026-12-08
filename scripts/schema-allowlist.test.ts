// @vitest-environment node
import { describe, expect, it } from "vitest";
import { findDisallowedKeywords } from "./schema-allowlist";

describe("findDisallowedKeywords", () => {
  it("accepts a schema that uses only allowed keywords", () => {
    const schema = {
      type: "object",
      title: "Thing",
      description: "A thing",
      additionalProperties: false,
      required: ["list"],
      properties: {
        list: { type: "array", minItems: 1, items: { anyOf: [{ const: "a" }, { enum: ["b", "c"] }] } },
        none: { type: "array", minItems: 0, items: { type: "string" } },
      },
    };
    expect(findDisallowedKeywords(schema)).toEqual([]);
  });

  it("does not treat property names as keywords", () => {
    const schema = { type: "object", properties: { pattern: { type: "string" }, format: { type: "string" } } };
    expect(findDisallowedKeywords(schema)).toEqual([]);
  });

  it.each([
    ["a constraint keyword", { type: "string", pattern: "a+" }, ["/pattern"]],
    ["additionalProperties true", { type: "object", additionalProperties: true }, ["/additionalProperties"]],
    ["a record", { type: "object", additionalProperties: { type: "string" } }, ["/additionalProperties"]],
    ["minItems above 1", { type: "array", minItems: 2 }, ["/minItems"]],
    ["tuple items", { type: "array", items: [{ type: "string" }] }, ["/items"]],
    ["a boolean subschema", { anyOf: [true] }, ["/anyOf/0"]],
    [
      "nested keywords, with escaped pointers",
      { properties: { "a/b~c": { items: { anyOf: [{ type: "number", minimum: 1 }] } } } },
      ["/properties/a~1b~0c/items/anyOf/0/minimum"],
    ],
  ])("reports %s", (_name, schema, paths) => {
    expect(findDisallowedKeywords(schema)).toEqual(paths);
  });
});
