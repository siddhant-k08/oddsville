import { WorldEvent } from "@oddsville/shared";
import { describe, expect, it } from "vitest";
import { createWorld, relationshipOf, RENT, tick, TICKS_PER_DAY, type Decisions, type World } from "./index";
import { testConfig } from "./testing/fixtures";
import { bakery, place, resident, run } from "./testing/helpers";

const THREE_DAYS = 3 * TICKS_PER_DAY;

describe("determinism", () => {
  const chatter = (w: World): Decisions =>
    w.clock.tick % 18 === 0 ? { dev: { type: "talk", to: "mara", text: "Busy day." } } : {};

  it("gives the same events for the same seed", () => {
    const a = run(createWorld(testConfig("s1")), THREE_DAYS, chatter);
    const b = run(createWorld(testConfig("s1")), THREE_DAYS, chatter);
    expect(a.events.length).toBeGreaterThan(100);
    expect(a.events).toEqual(b.events);
    expect(a.world).toEqual(b.world);
  });

  it("gives different events for another seed", () => {
    const a = run(createWorld(testConfig("s1")), THREE_DAYS);
    const b = run(createWorld(testConfig("s2")), THREE_DAYS);
    expect(a.events).not.toEqual(b.events);
  });

  it("continues identically from a restart snapshot", () => {
    const half = run(createWorld(testConfig()), 200);
    const restored = JSON.parse(JSON.stringify(half.world)) as World;
    expect(run(restored, 100).events).toEqual(run(half.world, 100).events);
  });

  it("leaves the previous world untouched", () => {
    const world = createWorld(testConfig());
    const before = structuredClone(world);
    run(world, 60);
    tick(world, { sam: { type: "move", to: "city" } });
    expect(world).toEqual(before);
  });

  it("emits valid events with unique ids", () => {
    const { events } = run(createWorld(testConfig()), THREE_DAYS);
    for (const event of events) expect(WorldEvent.safeParse(event).success).toBe(true);
    expect(new Set(events.map((e) => e.id)).size).toBe(events.length);
  });
});

describe("rule-based life", () => {
  it("walks residents to work by themselves", () => {
    const { world } = run(createWorld(testConfig()), 24); // 10:00
    expect(resident(world, "mara").location).toBe("bakery");
    expect(resident(world, "editor").location).toBe("town_hall");
  });

  it("charges rent at midnight", () => {
    const { events } = run(createWorld(testConfig()), 108); // 06:00 to midnight
    const rents = events.filter((e) => e.type === "rent_paid");
    expect(rents).toHaveLength(6);
    expect(rents.find((e) => e.residentId === "mara")).toMatchObject({ amount: RENT, day: 2, minute: 0 });
  });

  it("never takes money a resident does not have", () => {
    const start = { ...createWorld(testConfig()), clock: { tick: 107, day: 1, minute: 1430 } };
    resident(start, "sam").money = 5;
    const result = tick(start, {});
    expect(result.events).toContainEqual(expect.objectContaining({ type: "rent_paid", residentId: "sam", amount: 5 }));
    expect(resident(result.world, "sam").money).toBe(0);
  });
});

describe("bakery", () => {
  const opening = (events: WorldEvent[]) => events.find((e) => e.type === "business_status_changed");

  it("opens by day 3 when both of its staff keep working", () => {
    const { events, world } = run(createWorld(testConfig()), THREE_DAYS);
    expect(opening(events)).toMatchObject({ residentId: "mara", open: true });
    expect(opening(events)?.day).toBeLessThanOrEqual(3);
    expect(bakery(world).open).toBe(true);
  });

  it("misses day 3 when one of them stays away", () => {
    const devSkips = (): Decisions => ({ dev: { type: "idle" } });
    const { events } = run(createWorld(testConfig()), 3 * TICKS_PER_DAY - 36, devSkips); // end of day 3
    expect(opening(events)).toBeUndefined();
  });
});

describe("partnership", () => {
  const night = { tick: 107, day: 1, minute: 1430 };

  it("breaks when one partner is in the city at the end of the day", () => {
    const world = place({ ...createWorld(testConfig()), clock: night }, "dev", "city");
    const result = tick(world, {});
    expect(result.events).toContainEqual(expect.objectContaining({ type: "relationship_changed", status: "rivals" }));
    expect(relationshipOf(result.world, "mara", "dev")).toBe("rivals");
  });

  it("holds while both are in town", () => {
    const result = tick({ ...createWorld(testConfig()), clock: night }, {});
    expect(relationshipOf(result.world, "mara", "dev")).toBe("partners");
  });
});
