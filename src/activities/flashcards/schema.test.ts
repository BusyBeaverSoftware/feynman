import { describe, expect, it } from "vitest";
import validFixture from "./fixtures/flashcards.json";
import {
  flashcardsContentSchema,
  flashcardsResponseSchema,
  validateFlashcards,
  type FlashcardsContent,
} from "./schema";

const content = flashcardsContentSchema.parse(validFixture);

type Card = FlashcardsContent["cards"][number];
const card = (key: string, front = `Front ${key}`, back = `Back ${key}`): Card => ({ key, front, back });
const cards = (count: number) => Array.from({ length: count }, (_, i) => card(String(i)));

const parses = (changes: object) => flashcardsContentSchema.safeParse({ ...content, ...changes }).success;
const paths = (deck: Card[]) => validateFlashcards({ ...content, cards: deck }).map((issue) => issue.path);

describe("flashcards content schema", () => {
  it.each([
    [2, false],
    [3, true],
    [30, true],
    [31, false],
  ])("with %i cards parses: %s", (count, expected) => {
    expect(parses({ cards: cards(count) })).toBe(expected);
  });

  it("allows no hints", () => {
    expect(parses({ hints: ["A hint."] })).toBe(false);
  });

  it("allows only the four ratings in a response", () => {
    expect(flashcardsResponseSchema.safeParse({ ratings: { a: "again", b: "easy" } }).success).toBe(true);
    expect(flashcardsResponseSchema.safeParse({ ratings: { a: "ok" } }).success).toBe(false);
  });
});

describe("validateFlashcards", () => {
  it("accepts a valid deck", () => {
    expect(validateFlashcards(content)).toEqual([]);
  });

  it("rejects a duplicate key", () => {
    expect(paths([card("a"), card("b"), card("a")])).toEqual(["cards.2.key"]);
  });

  it("rejects an empty or blank side", () => {
    expect(paths([card("a", ""), card("b", "Front", "  \n"), card("c")])).toEqual(["cards.0.front", "cards.1.back"]);
  });
});
