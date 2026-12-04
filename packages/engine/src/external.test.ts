import { WorldEvent } from "@oddsville/shared";
import { describe, expect, it } from "vitest";
import { createWorld, openMarket, recordPaidAnswer, recordTrade, recordVisitorTrade } from "./index";
import { testConfig } from "./testing/fixtures";

const answer = { residentId: "dev", questionId: "q-1", commitment: "a".repeat(64) };

describe("recordPaidAnswer", () => {
  it("adds a public event with the next id and leaves the input alone", () => {
    const world = createWorld(testConfig());
    const result = recordPaidAnswer(world, answer);
    expect(result.events).toEqual([{ id: "e-1", tick: 0, day: 1, minute: 360, type: "paid_answer", ...answer }]);
    expect(WorldEvent.safeParse(result.events[0]).success).toBe(true);
    expect(result.world.nextEventId).toBe(2);
    expect(world.nextEventId).toBe(1);
  });

  it("refuses an unknown resident", () => {
    expect(() => recordPaidAnswer(createWorld(testConfig()), { ...answer, residentId: "ghost" })).toThrow();
  });
});

describe("recordTrade", () => {
  const template = {
    condition: { kind: "business_open" as const, residentId: "mara", day: 3 },
    question: "Will Mara's bakery open by Day 3?",
    subjects: ["mara"],
    closeDay: 3,
    headline: "Bakery watch",
    openingProbability: 0.7,
  };
  const trade = { residentId: "dev", side: "no" as const, amount: 10, priceAfter: 0.64, txRef: "0xabc" };

  it("records a trade on a market's pool as a public event", () => {
    const { world } = openMarket(createWorld(testConfig()), template);
    const marketId = world.markets[0]?.id ?? "";
    const result = recordTrade(world, { ...trade, marketId });
    expect(result.events).toMatchObject([{ type: "trade_executed", marketId, ...trade }]);
    expect(WorldEvent.safeParse(result.events[0]).success).toBe(true);
  });

  it("records a visitor's bet, naming the visitor and their wallet", () => {
    const { world } = openMarket(createWorld(testConfig()), template);
    const marketId = world.markets[0]?.id ?? "";
    const visit = { visitor: "Guest 3f2a", address: `0x${"ab".repeat(20)}`, marketId, side: "yes" as const, amount: 5, priceAfter: 0.72, txRef: "0xdef" };
    const result = recordVisitorTrade(world, visit);
    expect(WorldEvent.safeParse(result.events[0]).success).toBe(true);
    expect(() => recordVisitorTrade(world, { ...visit, marketId: "m-9" })).toThrow();
  });

  it("keeps its own type even when handed the trade request that carries another", () => {
    const { world } = openMarket(createWorld(testConfig()), template);
    const marketId = world.markets[0]?.id ?? "";
    const request = { type: "trade", ...trade, marketId } as Parameters<typeof recordTrade>[1];
    expect(recordTrade(world, request).events[0]?.type).toBe("trade_executed");
  });

  it("refuses unknown residents and markets", () => {
    const { world } = openMarket(createWorld(testConfig()), template);
    expect(() => recordTrade(world, { ...trade, marketId: "m-9" })).toThrow();
    expect(() => recordTrade(world, { ...trade, residentId: "ghost", marketId: world.markets[0]?.id ?? "" })).toThrow();
  });
});
