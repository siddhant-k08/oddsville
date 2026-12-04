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

  it("refuses a taken name and a fifth newcomer", () => {
    expect(() => moveIn(fresh(), newcomer("mara"))).toThrow(/already lives/);
    let world: World = fresh();
    for (const id of ["ada", "bo", "cy", "di"]) world = moveIn(world, newcomer(id)).world;
    expect(() => moveIn(world, newcomer("ed"))).toThrow(/room for 4/);
  });

  it("then live like anyone else: they walk to work when the day starts", () => {
    let world = moveIn(fresh(), newcomer("ada")).world;
    for (let i = 0; i < 20; i++) world = tick(world, {}).world;
    expect(resident(world, "ada").location).not.toBe(resident(world, "ada").persona.home);
  });
});
