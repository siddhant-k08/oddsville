import { describe, expect, it } from "vitest";
import {
  createWorld,
  heroScenario,
  parseScenario,
  relationshipOf,
  scriptedAnswer,
  TICKS_PER_DAY,
  type Decisions,
} from "./index";
import { bakery, run } from "./testing/helpers";

const { scenario, config } = heroScenario();
const persona = (id: string) => {
  const found = config.personas.find((p) => p.id === id);
  if (!found) throw new Error(`no persona ${id}`);
  return found;
};

describe("the hero town", () => {
  it("has six residents, including the editor and the broker", () => {
    const ids = config.personas.map((p) => p.id);
    expect(ids).toHaveLength(6);
    expect(ids).toEqual(expect.arrayContaining(["mara", "dev", "priya", scenario.gazetteId, scenario.brokerId]));
  });

  it("builds a world where Mara and Dev are partners and Priya is Dev's sister", () => {
    const world = createWorld(config);
    expect(relationshipOf(world, "mara", "dev")).toBe("partners");
    expect(relationshipOf(world, "priya", "dev")).toBe("family");
  });

  it("writes every relationship from both sides", () => {
    for (const p of config.personas) {
      for (const r of p.relationships) {
        expect(persona(r.residentId).relationships.map((back) => back.residentId)).toContain(p.id);
      }
    }
  });

  it("gives everyone a secret about someone who lives here", () => {
    const ids = config.personas.map((p) => p.id);
    for (const p of config.personas) {
      expect(p.secrets.length).toBeGreaterThan(0);
      for (const secret of p.secrets) if (secret.about) expect(ids).toContain(secret.about);
    }
  });

  it("lets Priya in on Dev's plan", () => {
    expect(persona("dev").secrets.map((s) => s.id)).toContain("city-job");
    expect(persona("priya").secrets.some((s) => s.about === "dev")).toBe(true);
    expect(persona("mara").secrets.some((s) => /city/i.test(s.fact))).toBe(false);
  });

  it("has no em dashes in persona text", () => {
    expect(JSON.stringify(config.personas)).not.toContain(String.fromCharCode(0x2014));
  });
});

describe("the seeded lie", () => {
  it("makes Dev lie on the first paid question only", () => {
    expect(scriptedAnswer(scenario, "dev", 0)).toMatchObject({ mode: "lie", secretId: "city-job" });
    expect(scriptedAnswer(scenario, "dev", 1)).toBeUndefined();
  });

  it("leaves everyone else free", () => {
    expect(scriptedAnswer(scenario, "mara", 0)).toBeUndefined();
  });

  it.each([
    ["an unknown resident", { residentId: "ghost" }],
    ["a secret the resident does not hold", { secretId: "nothing" }],
  ])("refuses a script naming %s", (_name, patch) => {
    const broken = { ...scenario, scriptedAnswers: scenario.scriptedAnswers.map((s) => ({ ...s, ...patch })) };
    expect(() => parseScenario(broken, config.personas)).toThrow();
  });

  it("refuses an opening market on someone without a business", () => {
    const openingMarket = { residentId: "dev", headline: "h", openingProbability: 0.5 };
    expect(() => parseScenario({ ...scenario, openingMarket }, config.personas)).toThrow(/business/);
  });

  it("refuses a broker who does not live here", () => {
    expect(() => parseScenario({ ...scenario, brokerId: "ghost" }, config.personas)).toThrow();
  });
});

describe("the Day 3 bakery market", () => {
  const endOfDay3 = 3 * TICKS_PER_DAY - 36;

  it("resolves yes, but not before Day 3, if everyone keeps to their routine", () => {
    // No chance at all: no missed deliveries, trips or departures.
    const { events } = run(createWorld({ ...config, drivers: [] }), endOfDay3);
    expect(events.find((e) => e.type === "business_status_changed")?.day).toBe(3);
  });

  it("resolves no if Dev stops working for more than a day", () => {
    const devSkips = (day: number): Decisions => (day <= 2 ? { dev: { type: "idle" } } : {});
    const { world } = run(createWorld(config), endOfDay3, (w) => devSkips(w.clock.day));
    expect(bakery(world).open).toBe(false);
  });
});
