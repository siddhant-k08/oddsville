import { describe, expect, it } from "vitest";
import { createWorld, relationshipOf, World } from "./index";
import { testConfig } from "./testing/fixtures";
import { resident } from "./testing/helpers";

type Config = ReturnType<typeof testConfig>;

describe("createWorld", () => {
  it("puts six residents at home with their money", () => {
    const world = createWorld(testConfig());
    expect(world.residents).toHaveLength(6);
    expect(resident(world, "dev")).toMatchObject({ location: "west_homes", money: 100 });
    expect(relationshipOf(world, "dev", "mara")).toBe("partners");
    expect(relationshipOf(world, "sam", "mara")).toBe("strangers");
  });

  it("survives a JSON round trip, for restart snapshots", () => {
    const world = createWorld(testConfig());
    expect(World.parse(JSON.parse(JSON.stringify(world)))).toEqual(world);
  });

  const firstRelationship = (c: Config) => {
    const found = c.personas[0]?.relationships[0];
    if (!found) throw new Error("fixture lost its relationship");
    return found;
  };

  it.each<[string, (c: Config) => void]>([
    ["duplicate residents", (c) => c.personas.push(...structuredClone(c.personas.slice(0, 1)))],
    ["a relationship with a stranger to the town", (c) => (firstRelationship(c).residentId = "ghost")],
    ["two views of one relationship", (c) => (firstRelationship(c).status = "rivals")],
    ["an unknown business owner", (c) => c.businesses.forEach((b) => (b.ownerId = "ghost"))],
  ])("refuses %s", (_name, breakIt) => {
    const config = testConfig();
    breakIt(config);
    expect(() => createWorld(config)).toThrow();
  });
});
