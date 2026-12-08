import { describe, expect, it } from "vitest";
import validFixture from "./fixtures/categorize.json";
import {
  categorizeContentSchema,
  categorizeResponseSchema,
  validateCategorize,
  type CategorizeContent,
} from "./schema";

const content = categorizeContentSchema.parse(validFixture);

const category = (key: string) => ({ key, label: `Category ${key}` });
const item = (key: string, categoryKey: string) => ({ key, text: `Item ${key}`, categoryKey });

const categories = [category("a"), category("b")];
const items = [item("1", "a"), item("2", "b"), item("3", "a"), item("4", "b")];

const paths = (changes: Partial<CategorizeContent>) =>
  validateCategorize({ ...content, categories, items, ...changes }).map((issue) => issue.path);

describe("categorize schemas", () => {
  it.each([1, 6])("rejects %i categories", (count) => {
    const many = Array.from({ length: count }, (_, i) => category(String(i)));
    expect(categorizeContentSchema.safeParse({ ...content, categories: many }).success).toBe(false);
  });

  it.each([3, 17])("rejects %i items", (count) => {
    const many = Array.from({ length: count }, (_, i) => item(String(i), "mammal"));
    expect(categorizeContentSchema.safeParse({ ...content, items: many }).success).toBe(false);
  });

  it("accepts a response with placed and unplaced items", () => {
    expect(categorizeResponseSchema.safeParse({ placement: { bat: "mammal", shark: null } }).success).toBe(true);
  });
});

describe("validateCategorize", () => {
  it("accepts a valid activity", () => {
    expect(validateCategorize(content)).toEqual([]);
    expect(paths({})).toEqual([]);
  });

  it("rejects a duplicate category key", () => {
    expect(paths({ categories: [...categories, category("a")] })).toEqual(["categories.2.key"]);
  });

  it("rejects a duplicate item key", () => {
    expect(paths({ items: [...items, item("1", "b")] })).toEqual(["items.4.key"]);
  });

  it("rejects an item pointing at an unknown category", () => {
    expect(paths({ items: [...items, item("5", "z")] })).toEqual(["items.4.categoryKey"]);
  });

  it("rejects a category with no items", () => {
    expect(paths({ categories: [...categories, category("c")] })).toEqual(["categories.2"]);
  });
});
