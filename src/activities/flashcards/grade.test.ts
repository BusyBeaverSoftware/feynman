import { describe, expect, it } from "vitest";
import { stubLabHost } from "../../labs/testing";
import type { Outcome } from "../core/types";
import validFixture from "./fixtures/flashcards.json";
import { gradeFlashcards } from "./grade";
import { flashcardsPlugin } from "./index";
import { flashcardsContentSchema, type Rating } from "./schema";

// Cards: length, mass (with a mnemonic), time.
const content = flashcardsContentSchema.parse(validFixture);
const deck = (length?: Rating, mass?: Rating, time?: Rating) => ({
  ratings: { ...(length && { length }), ...(mass && { mass }), ...(time && { time }) },
});

describe("gradeFlashcards", () => {
  it.each([
    ["nothing", deck(), 0],
    ["one card", deck("good"), 1 / 3],
    ["all but one", deck("easy", "good"), 2 / 3],
  ])("is ungraded with %s rated", (_name, response, rawScore) => {
    expect(gradeFlashcards(content, response)).toMatchObject({ rawScore, score: rawScore, outcome: "ungraded" });
  });

  it.each<[Rating, Rating, Rating, number, Outcome]>([
    ["good", "easy", "good", 1, "correct"],
    ["good", "hard", "easy", 2 / 3, "partial"],
    ["again", "good", "hard", 1 / 3, "partial"],
    ["again", "hard", "again", 0, "incorrect"],
  ])("grades a deck rated %s, %s, %s", (length, mass, time, rawScore, outcome) => {
    const result = gradeFlashcards(content, deck(length, mass, time));
    expect(result).toMatchObject({ rawScore, score: rawScore, outcome, grader: "self" });
  });

  it("ignores ratings of keys that are not cards", () => {
    const result = gradeFlashcards(content, { ratings: { other: "easy" } });
    expect(result).toMatchObject({ rawScore: 0, outcome: "ungraded" });
    expect(result.feedback).toBe("You rated 0 of 3 cards; 0 as good or easy.");
  });

  it("does not take an inherited property for a rating", () => {
    const cards = content.cards.map((card, i) => (i === 0 ? { ...card, key: "constructor" } : card));
    expect(gradeFlashcards({ ...content, cards }, deck()).feedback).toBe("You rated 0 of 3 cards; 0 as good or easy.");
  });

  it("reports one item per card and counts what was rated", () => {
    const result = gradeFlashcards(content, deck("easy", "hard"));
    expect(result.items).toEqual([
      { itemKey: "length", score: 1, correct: true },
      { itemKey: "mass", score: 0, correct: false },
      { itemKey: "time", score: 0, correct: false },
    ]);
    expect(result.feedback).toBe("You rated 2 of 3 cards; 1 as good or easy.");
  });

  it("seeds a review card for every card, rated or not, with any mnemonic on the back", () => {
    expect(gradeFlashcards(content, deck("good")).reviewSeeds).toEqual([
      { itemKey: "length", front: "SI base unit of length", back: "The metre (m)" },
      {
        itemKey: "mass",
        front: "SI base unit of mass",
        back: "The kilogram (kg)\n\nMnemonic: The only base unit with a prefix in its name.",
      },
      { itemKey: "time", front: "SI base unit of time", back: "The second (s)" },
    ]);
  });

  it("is not affected by hints used", async () => {
    const response = deck("good", "good", "good");
    const result = await flashcardsPlugin.grade(content, response, 3, {
      aiGrade: () => Promise.reject(new Error("no AI in tests")),
      labs: stubLabHost,
      online: false,
    });
    expect(result).toEqual(gradeFlashcards(content, response));
    expect(result).toMatchObject({ score: 1, outcome: "correct" });
  });
});
