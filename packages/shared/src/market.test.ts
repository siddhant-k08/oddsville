import { describe, expect, it } from "vitest";
import { Market, MarketCondition, MarketTemplate } from "./index";

const template = {
  condition: { kind: "business_open", residentId: "mara", day: 3 },
  question: "Will Mara's bakery open by Day 3?",
  subjects: ["mara", "dev"],
  closeDay: 3,
};

const market = {
  ...template,
  id: "m-1",
  headline: "Flour debt hangs over the new bakery",
  openingProbability: 0.7,
  status: "open",
};

describe("MarketCondition", () => {
  it.each([
    { kind: "business_open", residentId: "mara", day: 3 },
    { kind: "relationship_status", a: "mara", b: "dev", status: "partners" },
    { kind: "resident_location", residentId: "dev", location: "city" },
  ])("accepts $kind", (condition) => {
    expect(MarketCondition.parse(condition)).toEqual(condition);
  });

  it.each<[string, unknown]>([
    ["free-form condition", { kind: "vibes", residentId: "mara" }],
    ["day zero", { kind: "business_open", residentId: "mara", day: 0 }],
    ["relationship with self", { kind: "relationship_status", a: "dev", b: "dev", status: "partners" }],
    ["unknown location", { kind: "resident_location", residentId: "dev", location: "moon" }],
  ])("rejects %s", (_name, condition) => {
    expect(MarketCondition.safeParse(condition).success).toBe(false);
  });
});

describe("Market", () => {
  it("accepts a template and an open market", () => {
    expect(MarketTemplate.parse(template)).toEqual(template);
    expect(Market.parse(market)).toEqual(market);
  });

  it("accepts a resolved market with its outcome", () => {
    expect(Market.safeParse({ ...market, status: "resolved", outcome: "no" }).success).toBe(true);
  });

  it.each<[string, object]>([
    ["no subjects", { subjects: [] }],
    ["certain opening odds", { openingProbability: 1 }],
    ["resolved without outcome", { status: "resolved" }],
    ["open with outcome", { outcome: "yes" }],
  ])("rejects %s", (_name, patch) => {
    expect(Market.safeParse({ ...market, ...patch }).success).toBe(false);
  });
});
