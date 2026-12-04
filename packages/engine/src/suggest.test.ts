import { describe, expect, it } from "vitest";
import { createWorld, openMarket, suggestionTemplate, type World } from "./index";
import { testConfig } from "./testing/fixtures";
import { bakery } from "./testing/helpers";

const fresh = () => createWorld(testConfig());
const by = { name: "sid", address: `0x${"a".repeat(40)}`, at: new Date(0).toISOString() };
const reasonOf = (r: ReturnType<typeof suggestionTemplate>) => (r.ok ? "" : r.reason);

describe("visitor suggestions", () => {
  it("writes the question in code, so it matches how the market is settled", () => {
    const world = fresh();
    const result = suggestionTemplate(world, { kind: "resident_location", residentId: "dev", location: "city", closeDay: 2 });
    expect(result).toMatchObject({
      ok: true,
      template: { question: "Will dev be in the city at the end of Day 2?", subjects: ["dev"], closeDay: 2 },
    });
    const split = suggestionTemplate(world, { kind: "relationship_status", a: "mara", b: "dev", status: "rivals", closeDay: 3 });
    expect(split.ok && split.template.condition).toEqual({ kind: "relationship_status", a: "mara", b: "dev", status: "rivals" });
  });

  it("closes only tomorrow to three days out", () => {
    const world = fresh();
    expect(reasonOf(suggestionTemplate(world, { kind: "business_open", residentId: "mara", closeDay: 1 }))).toMatch(/Day 2 to Day 4/);
    expect(reasonOf(suggestionTemplate(world, { kind: "business_open", residentId: "mara", closeDay: 5 }))).toMatch(/Day 2 to Day 4/);
    expect(suggestionTemplate(world, { kind: "business_open", residentId: "mara", closeDay: 4 }).ok).toBe(true);
  });

  it("refuses questions whose answer is already known", () => {
    const world = fresh();
    expect(reasonOf(suggestionTemplate(world, { kind: "business_open", residentId: "dev", closeDay: 2 }))).toMatch(/no business/);
    const opened: World = structuredClone(world);
    bakery(opened).open = true;
    expect(reasonOf(suggestionTemplate(opened, { kind: "business_open", residentId: "mara", closeDay: 2 }))).toMatch(/already open/);
    // Only partners can change; family stays family.
    expect(reasonOf(suggestionTemplate(world, { kind: "relationship_status", a: "priya", b: "dev", status: "rivals", closeDay: 2 }))).toMatch(
      /not partners/,
    );
    expect(reasonOf(suggestionTemplate(world, { kind: "resident_location", residentId: "ghost", location: "city", closeDay: 2 }))).toMatch(
      /Nobody/,
    );
  });

  it("refuses a duplicate of an open market and caps visitor markets apart from the Gazette's", () => {
    let world = fresh();
    const suggest = (residentId: string) => suggestionTemplate(world, { kind: "resident_location", residentId, location: "park", closeDay: 2 });
    for (const id of ["dev", "mara", "priya"]) {
      const checked = suggest(id);
      if (!checked.ok) throw new Error(checked.reason);
      world = openMarket(world, { ...checked.template, headline: "h", openingProbability: 0.5, suggestedBy: by }).world;
    }
    expect(reasonOf(suggest("dev"))).toMatch(/already an open market/);
    expect(reasonOf(suggest("sam"))).toMatch(/Visitors already have 3/);
    expect(world.markets.every((m) => m.suggestedBy?.name === "sid")).toBe(true);
    // The Gazette's own markets still open.
    const gazette = openMarket(world, {
      condition: { kind: "business_open", residentId: "mara", day: 2 },
      question: "Will Mara's bakery open by the end of Day 2?",
      subjects: ["mara"],
      closeDay: 2,
      headline: "h",
      openingProbability: 0.5,
    });
    expect(gazette.world.markets).toHaveLength(4);
  });
});
