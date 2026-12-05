import { describe, expect, it } from "vitest";
import { TICKS_PER_DAY } from "./clock";
import type { Driver } from "./drivers";
import { outsiderView } from "./drivers";
import { inBand, simulateOdds } from "./odds";
import { heroScenario } from "./scenario";
import { createWorld, findResident, type World } from "./state";
import { tick } from "./tick";
import { testConfig } from "./testing/fixtures";

const leave = (chance: number, publicChance = chance): Driver => ({
  kind: "leave",
  residentId: "dev",
  chanceByDay: [chance],
  publicChance,
  note: "test",
});
const supply = (chance: number): Driver => ({ kind: "supply", location: "bakery", chance, note: "test" });

function run(world: World, ticks: number) {
  const events = [];
  for (let i = 0; i < ticks; i++) {
    const result = tick(world, {});
    world = result.world;
    events.push(...result.events);
  }
  return { world, events };
}

describe("story drivers", () => {
  it("sends a resident to the city for good when the morning roll says so, whatever they decide", () => {
    const start = createWorld({ ...testConfig(), drivers: [leave(1)] });
    const { world, events } = run(start, TICKS_PER_DAY);
    expect(world.gone).toEqual(["dev"]);
    expect(events.filter((e) => e.type === "resident_set_off")).toMatchObject([{ residentId: "dev", to: "city", day: 2 }]);
    let later = world;
    for (let i = 0; i < 60; i++) later = tick(later, { dev: { type: "move", to: "bakery" } }).world;
    expect(findResident(later, "dev")?.location).toBe("city");
  });

  it("never fires at chance 0, and rolls nothing on day 1", () => {
    const { world, events } = run(createWorld({ ...testConfig(), drivers: [leave(0)] }), TICKS_PER_DAY * 3);
    expect(world.gone).toEqual([]);
    expect(events.some((e) => e.type === "resident_set_off")).toBe(false);
  });

  it("stops bakery shifts counting on a day without a delivery", () => {
    const short = run(createWorld({ ...testConfig(), drivers: [supply(0)] }), TICKS_PER_DAY * 2);
    const fine = run(createWorld({ ...testConfig(), drivers: [supply(1)] }), TICKS_PER_DAY * 2);
    const shifts = (w: World) => w.businesses.find((b) => b.location === "bakery")?.shifts ?? 0;
    expect(short.world.shortages).toEqual(["bakery"]);
    expect(short.events.filter((e) => e.type === "delivery_missed")).toHaveLength(2);
    expect(fine.world.shortages).toEqual([]);
    expect(shifts(short.world)).toBeLessThan(shifts(fine.world));
  });

  it("shows outsiders only the public chance", () => {
    const world = createWorld({ ...testConfig(), drivers: [leave(0.9, 0.1), supply(0.8)] });
    expect(outsiderView(world).drivers).toEqual([leave(0.1, 0.1), supply(0.8)]);
    expect(world.drivers[0]).toEqual(leave(0.9, 0.1));
  });
});

describe("simulated odds", () => {
  const { config } = heroScenario();
  const town = createWorld(config);

  it("is the same every time for the same town", () => {
    const city = { kind: "resident_location", residentId: "dev", location: "city" } as const;
    expect(simulateOdds(town, city, 3, 40)).toBe(simulateOdds(town, city, 3, 40));
  });

  it("prices the hero town's stories inside the band, and a trip with no cause far below it", () => {
    const dev = simulateOdds(town, { kind: "resident_location", residentId: "dev", location: "city" }, 4);
    const bakery = simulateOdds(town, { kind: "business_open", residentId: "mara", day: 3 }, 3);
    const calm = createWorld({ ...config, drivers: config.drivers?.filter((d) => d.kind !== "trips") });
    const mara = simulateOdds(calm, { kind: "resident_location", residentId: "mara", location: "city" }, 3);
    expect(inBand(dev)).toBe(true);
    expect(inBand(bakery)).toBe(true);
    expect(mara).toBeLessThan(0.15);
  });

  it("uses the public chance, not the true one", () => {
    const world = createWorld({ ...testConfig(), drivers: [leave(1, 0)] });
    expect(simulateOdds(world, { kind: "resident_location", residentId: "dev", location: "city" }, 3, 20)).toBe(0);
  });

  it("knows what is already settled", () => {
    const world = { ...createWorld({ ...testConfig(), drivers: [leave(0)] }), gone: ["dev"] };
    expect(simulateOdds(world, { kind: "resident_location", residentId: "dev", location: "city" }, 2, 20)).toBe(1);
  });
});
