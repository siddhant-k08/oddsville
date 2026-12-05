import { describe, expect, it } from "vitest";
import { TICKS_PER_DAY } from "./clock";
import { onTrip, outsiderView, plansKnownTo, type Driver } from "./drivers";
import { inBand, simulateOdds } from "./odds";
import { heroScenario } from "./scenario";
import { createWorld, findResident, type World } from "./state";
import { tick } from "./tick";
import { testConfig } from "./testing/fixtures";

const trips = (chance: number): Driver => ({ kind: "trips", chance, note: "test" });
const run = (world: World, ticks: number, decisions = {}) => {
  const events = [];
  for (let i = 0; i < ticks; i++) {
    const result = tick(world, decisions);
    world = result.world;
    events.push(...result.events);
  }
  return { world, events };
};

describe("planned trips", () => {
  it("are drawn two days ahead, from the start", () => {
    const world = createWorld({ ...testConfig(), drivers: [trips(1)] });
    expect(world.plannedThrough).toBe(3);
    expect([...new Set(world.trips.map((t) => t.day))]).toEqual([2, 3]);
    expect(run(world, TICKS_PER_DAY).world.plannedThrough).toBe(4);
  });

  it("take the traveller to the city that day, whatever they decide, and let them home after", () => {
    const start = createWorld({ ...testConfig(), drivers: [trips(1)] });
    const dayTwoNoon = run(start, TICKS_PER_DAY, {}).world;
    expect(onTrip(dayTwoNoon, "mara")).toBe(true);
    let world = dayTwoNoon;
    for (let i = 0; i < 40; i++) world = tick(world, { mara: { type: "move", to: "bakery" } }).world;
    expect(findResident(world, "mara")?.location).toBe("city");
    const home = run({ ...world, drivers: [trips(0)], trips: [] }, 100).world;
    expect(findResident(home, "mara")?.location).not.toBe("city");
  });

  it("are known to the traveller and their confidant only, and hidden from the pricer", () => {
    const world = createWorld({ ...testConfig(), drivers: [trips(0)] });
    const planned: World = { ...world, trips: [{ residentId: "dev", day: 3, confidant: "priya" }] };
    expect(plansKnownTo(planned, "dev").join(" ")).toContain("Day 3 in the city");
    expect(plansKnownTo(planned, "priya").join(" ")).toContain("dev told you privately");
    expect(plansKnownTo(planned, "mara").join(" ")).not.toContain("told you");
    expect(outsiderView(planned).trips).toEqual([]);
    const city = { kind: "resident_location", residentId: "dev", location: "city" } as const;
    expect(simulateOdds(planned, city, 3, 30)).toBe(0);
  });

  it("keep a real city question about every resident of the hero town", () => {
    const town = createWorld(heroScenario().config);
    for (const id of ["mara", "priya", "juno"]) {
      expect(inBand(simulateOdds(town, { kind: "resident_location", residentId: id, location: "city" }, 3))).toBe(true);
    }
  });
});

describe("a missed delivery", () => {
  it("shuts an open bakery until the staff have worked enough shifts", () => {
    const supply: Driver = { kind: "supply", location: "bakery", chance: 0, reopenShifts: 2, note: "test" };
    const world = createWorld({ ...testConfig(), drivers: [supply] });
    const open: World = { ...world, businesses: world.businesses.map((b) => ({ ...b, open: true, shifts: b.shiftsNeeded })) };
    const after = run(open, TICKS_PER_DAY - 36);
    expect(after.events).toContainEqual(expect.objectContaining({ type: "business_status_changed", open: false }));
    expect(after.world.businesses[0]).toMatchObject({ open: false, shifts: open.businesses[0]?.shiftsNeeded ? open.businesses[0].shiftsNeeded - 2 : -1 });
  });
});
