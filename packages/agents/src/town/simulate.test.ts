import { TICKS_PER_DAY } from "@oddsville/engine";
import { describe, expect, it } from "vitest";
import { createBudget } from "../llm/budget";
import { createLlm } from "../llm/client";
import { createFakeProvider } from "../llm/fake";
import { heroWorld } from "./fixtures";
import { createAgentsState } from "./mind";
import { simulate } from "./simulate";
import { MAX_PER_TURN } from "./triggers";

/** Everyone asked greets the first person with them, or goes back to work. */
function townsfolk() {
  return createFakeProvider(({ prompt }) => {
    const actions = prompt.split("\n## ").slice(1).map((block) => {
      const residentId = block.slice(0, block.indexOf(":"));
      const here = /here with you: ([a-z]+)/.exec(block)?.[1];
      return { residentId, action: here ? { type: "talk", to: here, text: "Hello." } : { type: "work" } };
    });
    return JSON.stringify({ actions });
  });
}

async function day() {
  const provider = townsfolk();
  const llm = createLlm({
    chains: { routine: ["fake"], important: ["fake"] },
    provider: () => provider,
    budget: createBudget({ fake: { rpm: 1000, tpm: 10_000_000, rpd: 1000 } }),
    now: () => 0,
  });
  const world = heroWorld();
  const result = await simulate(llm, world, createAgentsState(world), TICKS_PER_DAY);
  return { ...result, provider };
}

describe("a day with the fake provider", () => {
  it("runs with at most one call per half hour slot and a few thinkers each", async () => {
    const { provider, turns, events, state } = await day();
    expect(provider.requests.length).toBe(turns);
    expect(turns).toBeGreaterThan(20);
    expect(turns).toBeLessThanOrEqual(48);
    for (const { prompt } of provider.requests) {
      expect(prompt.split("\n## ").length - 1).toBeLessThanOrEqual(MAX_PER_TURN);
    }
    expect(events.filter((e) => e.type === "resident_talked").length).toBeGreaterThan(10);
    expect(events.filter((e) => e.type === "resident_worked").length).toBeGreaterThan(10);
    expect(Object.values(state.minds).some((m) => m.memory.length > 0)).toBe(true);
  });

  it("is repeatable", async () => {
    expect((await day()).events).toEqual((await day()).events);
  });
});
