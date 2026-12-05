import { describe, expect, it } from "vitest";
import { sendResident } from "./external";
import { addNewcomer } from "./newcomer";
import { createRng } from "./rng";
import { createWorld, findResident, type World } from "./state";
import { SENT_TICKS, tick } from "./tick";
import { testConfig } from "./testing/fixtures";

function withNewcomer(): World {
  const world = createWorld(testConfig());
  addNewcomer(
    { world, rng: createRng(world.rng), events: [], effects: [], rejected: [] },
    { id: "ada", name: "Ada", job: "barista", character: { traits: ["warm"], goals: ["bet"], secret: "x" }, look: "character-male-a", by: "Sid", address: `0x${"a".repeat(40)}` },
  );
  return world;
}
const run = (world: World, ticks: number, decisions = {}) => {
  for (let i = 0; i < ticks; i++) world = tick(world, decisions).world;
  return world;
};
const at = (world: World) => findResident(world, "ada")?.location;

describe("sending a newcomer somewhere", () => {
  it("takes them there, keeps them there whatever a model decides, then lets routine resume", () => {
    let world = sendResident(withNewcomer(), "ada", "park").world;
    world = run(world, 12);
    expect(at(world)).toBe("park");
    world = run(world, 6, { ada: { type: "move", to: "market" } });
    expect(at(world)).toBe("park");
    world = run(world, SENT_TICKS, {});
    expect(findResident(world, "ada")?.sent).toBeUndefined();
  });

  it("can be called off, and refuses residents who are not newcomers", () => {
    const sent = sendResident(withNewcomer(), "ada", "park").world;
    expect(findResident(sendResident(sent, "ada", null).world, "ada")?.sent).toBeUndefined();
    expect(() => sendResident(sent, "mara", "park")).toThrow(/newcomer/);
  });
});
