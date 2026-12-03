import { describe, expect, it } from "vitest";
import { WorldEvent } from "./index";

const at = { id: "e-1", tick: 4, day: 1, minute: 480 };
const hash = "a".repeat(64);

const valid = [
  { ...at, type: "resident_moved", residentId: "dev", from: "west_homes", to: "bakery" },
  { ...at, type: "resident_talked", residentId: "dev", to: "mara", location: "bakery", text: "Hi." },
  { ...at, type: "resident_worked", residentId: "mara", location: "bakery", earned: 12 },
  { ...at, type: "item_bought", residentId: "dev", item: "coffee", price: 3 },
  { ...at, type: "rent_paid", residentId: "dev", amount: 20 },
  { ...at, type: "business_status_changed", residentId: "mara", open: true },
  { ...at, type: "relationship_changed", a: "mara", b: "dev", status: "rivals" },
  { ...at, type: "paid_answer", questionId: "q-1", residentId: "dev", commitment: hash },
  {
    ...at,
    type: "receipt_revealed",
    questionId: "q-1",
    residentId: "dev",
    mode: "lie",
    answer: "I am staying.",
    salt: "b".repeat(32),
    commitment: hash,
  },
  {
    ...at,
    type: "market_opened",
    market: {
      id: "m-1",
      condition: { kind: "business_open", residentId: "mara", day: 3 },
      question: "Will Mara's bakery open by Day 3?",
      headline: "Flour debt",
      subjects: ["mara"],
      openingProbability: 0.7,
      closeDay: 3,
      status: "open",
    },
  },
  { ...at, type: "market_closed", marketId: "m-1" },
  { ...at, type: "market_resolved", marketId: "m-1", outcome: "no" },
  { ...at, type: "trade_executed", residentId: "broker", marketId: "m-1", side: "no", amount: 1, priceAfter: 0.6 },
];

describe("WorldEvent", () => {
  it.each(valid)("accepts $type", (event) => {
    expect(WorldEvent.parse(event)).toEqual(event);
  });

  it("never carries the answer or mode of an unrevealed paid answer", () => {
    const leaky = { ...at, type: "paid_answer", questionId: "q-1", residentId: "dev", commitment: hash, mode: "lie", answer: "x" };
    expect(WorldEvent.parse(leaky)).not.toHaveProperty("mode");
    expect(WorldEvent.parse(leaky)).not.toHaveProperty("answer");
  });

  it.each<[string, unknown]>([
    ["unknown type", { ...at, type: "dragon_attack" }],
    ["minute past midnight", { ...valid[4], minute: 1440 }],
    ["day zero", { ...valid[4], day: 0 }],
    ["short commitment", { ...valid[7], commitment: "abc" }],
    ["price above 1", { ...valid[12], priceAfter: 1.2 }],
  ])("rejects %s", (_name, event) => {
    expect(WorldEvent.safeParse(event).success).toBe(false);
  });
});
