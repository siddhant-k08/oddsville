import type { Market } from "@oddsville/shared";
import { describe, expect, it } from "vitest";
import { createWorld, ITEMS, tick, type World } from "./index";
import { testConfig } from "./testing/fixtures";
import { bakery, place, resident, run } from "./testing/helpers";

const fresh = () => createWorld(testConfig());

/** Runs one tick with a decision for one resident and returns what that resident caused. */
function act(world: World, id: string, action: unknown) {
  const result = tick(world, { [id]: action });
  return {
    ...result,
    mine: result.events.filter((e) => "residentId" in e && e.residentId === id),
    rejection: result.rejected.find((r) => r.residentId === id),
  };
}

describe("move", () => {
  it("walks one road per tick until it arrives", () => {
    const first = act(fresh(), "sam", { type: "move", to: "city" });
    expect(first.mine).toMatchObject([{ type: "resident_moved", from: "west_homes", to: "market" }]);
    const later = run(first.world, 2);
    expect(resident(later.world, "sam").location).toBe("city");
  });

  it("keeps a decided errand until the routine block changes", () => {
    const sent = act(fresh(), "sam", { type: "move", to: "square" });
    // 06:10 to 07:50 is still the sleep block.
    const held = run(sent.world, 10);
    expect(resident(held.world, "sam").location).toBe("square");
    // 08:00 starts the work block, so sam heads for the park.
    const back = run(held.world, 6);
    expect(resident(back.world, "sam").location).toBe("park");
  });

  it("rejects moving to where the resident already is", () => {
    const result = act(fresh(), "sam", { type: "move", to: "west_homes" });
    expect(result.mine).toEqual([]);
    expect(result.rejection?.reason).toMatch(/already/);
  });
});

describe("talk", () => {
  it("is heard by someone in the same place", () => {
    const result = act(fresh(), "mara", { type: "talk", to: "dev", text: "Morning." });
    expect(result.mine).toMatchObject([{ type: "resident_talked", to: "dev", location: "west_homes", text: "Morning." }]);
  });

  it.each([
    ["someone elsewhere", "priya"],
    ["themself", "mara"],
    ["nobody", "ghost"],
  ])("rejects talking to %s", (_name, to) => {
    const result = act(fresh(), "mara", { type: "talk", to, text: "Hi." });
    expect(result.mine).toEqual([]);
    expect(result.rejection).toBeDefined();
  });
});

describe("work", () => {
  it("pays once an hour at the workplace", () => {
    const atWork = place(fresh(), "mara", "bakery");
    const first = act(atWork, "mara", { type: "work" });
    expect(first.mine).toMatchObject([{ type: "resident_worked", location: "bakery" }]);
    const earned = resident(first.world, "mara").money - 100;
    expect(earned).toBeGreaterThan(0);
    expect(first.mine[0]).toMatchObject({ earned });
    const again = act(first.world, "mara", { type: "work" });
    expect(again.mine).toEqual([]);
    expect(again.rejection?.reason).toMatch(/hour/);
  });

  it("rejects working away from the workplace", () => {
    const result = act(fresh(), "mara", { type: "work" });
    expect(result.rejection?.reason).toMatch(/workplace/);
  });
});

describe("buy", () => {
  it("charges the buyer", () => {
    const result = act(place(fresh(), "sam", "cafe"), "sam", { type: "buy", item: "coffee" });
    expect(result.mine).toMatchObject([{ type: "item_bought", item: "coffee", price: ITEMS.coffee.price }]);
    expect(resident(result.world, "sam").money).toBe(100 - ITEMS.coffee.price);
  });

  it("pays the owner when the shop is a resident's business", () => {
    const world = place(fresh(), "sam", "bakery");
    bakery(world).open = true;
    const result = act(world, "sam", { type: "buy", item: "bread" });
    expect(resident(result.world, "mara").money).toBe(100 + ITEMS.bread.price);
  });

  it.each<[string, (w: World) => World, string]>([
    ["in the wrong place", (w) => w, "coffee"],
    ["at a business that is not open", (w) => place(w, "sam", "bakery"), "bread"],
    [
      "without the money",
      (w) => {
        const poor = place(w, "sam", "cafe");
        resident(poor, "sam").money = 1;
        return poor;
      },
      "coffee",
    ],
  ])("rejects buying %s", (_name, setUp, item) => {
    const result = act(setUp(fresh()), "sam", { type: "buy", item });
    expect(result.mine).toEqual([]);
    expect(result.rejection).toBeDefined();
  });
});

describe("trade", () => {
  const market: Market = {
    id: "m-1",
    condition: { kind: "business_open", residentId: "mara", day: 3 },
    question: "Will Mara's bakery open by Day 3?",
    headline: "Opening day",
    subjects: ["mara"],
    openingProbability: 0.7,
    closeDay: 3,
    status: "open",
  };

  it("hands an order on an open market to the chain layer", () => {
    const world = { ...fresh(), markets: [market] };
    const result = act(world, "broker", { type: "trade", marketId: "m-1", side: "no", amount: 2 });
    expect(result.effects).toEqual([{ type: "trade", residentId: "broker", marketId: "m-1", side: "no", amount: 2 }]);
    expect(result.mine).toEqual([]);
  });

  it("rejects an order on a market that is not open", () => {
    const world: World = { ...fresh(), markets: [{ ...market, status: "closed" }] };
    const result = act(world, "broker", { type: "trade", marketId: "m-1", side: "no", amount: 2 });
    expect(result.effects).toEqual([]);
    expect(result.rejection?.reason).toMatch(/market/);
  });
});

describe("idle and bad input", () => {
  it("does nothing for idle", () => {
    const result = act(fresh(), "mara", { type: "idle" });
    expect(result.mine).toEqual([]);
    expect(result.rejection).toBeUndefined();
  });

  it.each<[string, unknown]>([
    ["an unknown action", { type: "fly" }],
    ["a paid answer, which has its own path", { type: "answer_paid_question", questionId: "q", mode: "lie", text: "x" }],
    ["not an object", "work"],
  ])("turns %s into idle", (_name, action) => {
    const result = act(fresh(), "mara", action);
    expect(result.mine).toEqual([]);
    expect(result.rejection).toBeDefined();
  });

  it("reports a decision for someone who does not live here", () => {
    const result = act(fresh(), "ghost", { type: "idle" });
    expect(result.rejection?.reason).toMatch(/resident/);
  });
});
