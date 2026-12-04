import { WorldEvent } from "@oddsville/shared";
import { describe, expect, it } from "vitest";
import { createWorld, moveIn, tick, type NewcomerInput, type World } from "./index";
import { testConfig } from "./testing/fixtures";
import { resident } from "./testing/helpers";

const fresh = () => createWorld(testConfig());
const newcomer = (id: string, name = id.charAt(0).toUpperCase() + id.slice(1)): NewcomerInput => ({
  id,
  name,
  job: "barista",
  character: { traits: ["shy", "kind"], goals: ["Make a friend"], secret: "Ran away from the city." },
  look: "character-male-a",
  by: "Sid",
  address: `0x${"a".repeat(40)}`,
});

describe("newcomers", () => {
  it("move in at home with a working routine around their job, and the town hears of it", () => {
    const { world, events } = moveIn(fresh(), newcomer("ada"));
    const ada = resident(world, "ada");
    expect(ada.persona).toMatchObject({ name: "Ada", job: "Barista", workplace: "cafe", relationships: [] });
    expect(ada.location).toBe(ada.persona.home);
    expect(ada.persona.routine.find((s) => s.activity === "work")?.at).toBe("cafe");
    expect(ada.newcomer).toMatchObject({ by: "Sid", look: "character-male-a", arrivedDay: 1 });
    expect(events).toEqual([expect.objectContaining({ type: "resident_arrived", residentId: "ada", by: "Sid", home: ada.persona.home })]);
    expect(WorldEvent.safeParse(events[0]).success).toBe(true);
  });

  it("fill the emptier side of town", () => {
    let world: World = fresh();
    const homes: string[] = [];
    for (const id of ["ada", "bo", "cy"]) {
      world = moveIn(world, newcomer(id)).world;
      homes.push(resident(world, id).persona.home);
    }
    // The test town has three in West Homes and three in East Homes.
    expect(homes).toEqual(["west_homes", "east_homes", "west_homes"]);
  });

  it("refuses a taken name", () => {
    expect(() => moveIn(fresh(), newcomer("mara"))).toThrow(/already lives/);
  });

  it("make room for a fifth: the first newcomer walks to the city, leaves, and is remembered", () => {
    let world: World = fresh();
    for (const id of ["ada", "bo", "cy", "di", "ed"]) world = moveIn(world, newcomer(id)).world;
    expect(resident(world, "ada").newcomer?.leaving).toBe(true);
    expect(world.residents.filter((r) => r.newcomer && !r.newcomer.leaving)).toHaveLength(4);

    const events: WorldEvent[] = [];
    const seen: string[] = [];
    for (let i = 0; i < 12 && world.residents.some((r) => r.persona.id === "ada"); i++) {
      const result = tick(world, { ada: { type: "move", to: "park" } });
      world = result.world;
      events.push(...result.events);
      const ada = world.residents.find((r) => r.persona.id === "ada");
      if (ada) seen.push(ada.location);
    }
    // One hop at a time, whatever the model asked for, and gone once in the city.
    expect(seen.length).toBeGreaterThan(1);
    expect(seen).not.toContain("park");
    expect(world.residents.some((r) => r.persona.id === "ada")).toBe(false);
    expect(world.departed).toEqual([{ id: "ada", name: "Ada", by: "Sid" }]);
    expect(events).toContainEqual(expect.objectContaining({ type: "resident_left", residentId: "ada", name: "Ada" }));
    expect(() => moveIn(world, newcomer("ada"))).toThrow(/already lived/);
  });

  it("then live like anyone else: they walk to work when the day starts", () => {
    let world = moveIn(fresh(), newcomer("ada")).world;
    for (let i = 0; i < 20; i++) world = tick(world, {}).world;
    expect(resident(world, "ada").location).not.toBe(resident(world, "ada").persona.home);
  });
});
