import type { MarketTemplate } from "@oddsville/shared";
import { WorldEvent } from "@oddsville/shared";
import { describe, expect, it } from "vitest";
import { createWorld, openMarket, recordReveals, resolveCondition, tick, type World } from "./index";
import { testConfig } from "./testing/fixtures";
import { bakery, place } from "./testing/helpers";

const fresh = () => createWorld(testConfig());
const bakeryMarket: MarketTemplate = {
  condition: { kind: "business_open", residentId: "mara", day: 1 },
  question: "Will Mara's bakery open by the end of Day 1?",
  subjects: ["mara", "dev"],
  closeDay: 1,
};
const partners: MarketTemplate = {
  condition: { kind: "relationship_status", a: "mara", b: "dev", status: "partners" },
  question: "Will Mara and Dev still be partners?",
  subjects: ["mara", "dev"],
  closeDay: 1,
};
const inCity: MarketTemplate = {
  condition: { kind: "resident_location", residentId: "dev", location: "city" },
  question: "Will Dev be in the city?",
  subjects: ["dev"],
  closeDay: 1,
};
const opening = { headline: "Flour and doubt", openingProbability: 0.7 };
const open = (world: World, template: MarketTemplate) => openMarket(world, { ...template, ...opening }).world;
const atMidnight = (world: World): World => ({ ...world, clock: { tick: 107, day: 1, minute: 1430 } });

describe("openMarket", () => {
  it("adds an open market and says so", () => {
    const result = openMarket(fresh(), { ...bakeryMarket, ...opening });
    expect(result.world.markets).toMatchObject([{ id: "m-1", status: "open", headline: "Flour and doubt", openedDay: 1 }]);
    expect(result.events).toMatchObject([{ type: "market_opened", market: { id: "m-1" } }]);
    expect(WorldEvent.safeParse(result.events[0]).success).toBe(true);
  });

  it("refuses a second open market on the same thing", () => {
    expect(() => open(open(fresh(), bakeryMarket), { ...bakeryMarket, closeDay: 2 })).toThrow(/already/);
  });

  it("refuses a close day that has passed", () => {
    expect(() => open({ ...fresh(), clock: { tick: 200, day: 2, minute: 0 } }, bakeryMarket)).toThrow(/passed/);
  });

  it("keeps at most five open", () => {
    let world = fresh();
    for (const id of ["mara", "dev", "priya", "editor", "broker"]) {
      world = open(world, { ...inCity, condition: { kind: "resident_location", residentId: id, location: "city" } });
    }
    expect(() => open(world, bakeryMarket)).toThrow(/open markets/);
  });
});

describe("resolver", () => {
  it.each<[string, MarketTemplate, (w: World) => World, "yes" | "no"]>([
    ["a closed business", bakeryMarket, (w) => w, "no"],
    ["an open business", bakeryMarket, (w) => (bakery(w).open = true, w), "yes"],
    ["partners", partners, (w) => w, "yes"],
    ["someone in town", inCity, (w) => w, "no"],
    ["someone in the city", inCity, (w) => place(w, "dev", "city"), "yes"],
  ])("answers for %s", (_name, template, setUp, outcome) => {
    expect(resolveCondition(setUp(fresh()), template.condition)).toBe(outcome);
  });
});

describe("closing", () => {
  it("closes and resolves a market when its last day ends", () => {
    const result = tick(atMidnight(open(fresh(), bakeryMarket)), {});
    expect(result.events.filter((e) => e.type.startsWith("market"))).toMatchObject([
      { type: "market_closed", marketId: "m-1", day: 2, minute: 0 },
      { type: "market_resolved", marketId: "m-1", outcome: "no" },
    ]);
    expect(result.world.markets[0]).toMatchObject({ status: "resolved", outcome: "no" });
  });

  it("leaves a market open until then, and resolves it only once", () => {
    const later = open(fresh(), { ...bakeryMarket, closeDay: 2 });
    expect(tick(atMidnight(later), {}).world.markets[0]?.status).toBe("open");
    const done = tick(atMidnight(open(fresh(), bakeryMarket)), {}).world;
    const again = tick({ ...done, clock: { tick: 251, day: 2, minute: 1430 } }, {});
    expect(again.events.some((e) => e.type === "market_resolved")).toBe(false);
  });

  it("judges the town as the day ended, including what the night broke", () => {
    const world = place(open(fresh(), partners), "dev", "city");
    expect(tick(atMidnight(world), {}).world.markets[0]?.outcome).toBe("no");
  });
});

describe("recordReveals", () => {
  it("publishes each opened receipt as an event", () => {
    const reveal = {
      questionId: "q-1",
      residentId: "dev",
      mode: "lie" as const,
      answer: "I am staying.",
      salt: "a".repeat(32),
      commitment: "b".repeat(64),
    };
    const result = recordReveals(fresh(), [reveal, { ...reveal, questionId: "q-2" }]);
    expect(result.events.map((e) => [e.id, e.type])).toEqual([["e-1", "receipt_revealed"], ["e-2", "receipt_revealed"]]);
    expect(result.events[0]).toMatchObject(reveal);
  });
});
