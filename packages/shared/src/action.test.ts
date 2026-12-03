import { describe, expect, it } from "vitest";
import { z } from "zod";
import { Action, TownAction } from "./index";

const valid = [
  { type: "move", to: "bakery" },
  { type: "talk", to: "dev", text: "Morning." },
  { type: "work" },
  { type: "buy", item: "coffee" },
  { type: "trade", marketId: "m-1", side: "yes", amount: 2.5 },
  { type: "idle" },
  { type: "answer_paid_question", questionId: "q-1", mode: "lie", text: "I am staying." },
];

const invalid: [string, unknown][] = [
  ["unknown type", { type: "fly" }],
  ["unknown location", { type: "move", to: "moon" }],
  ["empty speech", { type: "talk", to: "dev", text: "   " }],
  ["speech too long", { type: "talk", to: "dev", text: "a".repeat(281) }],
  ["bad resident id", { type: "talk", to: "Dev Patel", text: "Hi" }],
  ["unknown item", { type: "buy", item: "yacht" }],
  ["zero trade", { type: "trade", marketId: "m-1", side: "yes", amount: 0 }],
  ["unknown side", { type: "trade", marketId: "m-1", side: "maybe", amount: 1 }],
  ["unknown answer mode", { type: "answer_paid_question", questionId: "q-1", mode: "shrug", text: "?" }],
];

describe("Action", () => {
  it.each(valid)("accepts $type", (action) => {
    expect(Action.parse(action)).toEqual(action);
  });

  it.each(invalid)("rejects %s", (_name, action) => {
    expect(Action.safeParse(action).success).toBe(false);
  });
});

describe("TownAction", () => {
  it("excludes paid answers, which get their own call", () => {
    const answer = { type: "answer_paid_question", questionId: "q-1", mode: "truth", text: "Yes." };
    expect(TownAction.safeParse(answer).success).toBe(false);
    expect(TownAction.safeParse({ type: "idle" }).success).toBe(true);
  });

  it("converts to JSON schema for structured model output", () => {
    expect(() => z.toJSONSchema(TownAction)).not.toThrow();
  });
});
