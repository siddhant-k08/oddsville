import type { Market, WorldEvent } from "@oddsville/shared";
import { describe, expect, it } from "vitest";
import { at, heroWorld } from "./fixtures";
import { createAgentsState, observe } from "./mind";
import { buildTownPrompt, estimateTokens } from "./prompt";

const market: Market = {
  id: "m-1",
  condition: { kind: "business_open", residentId: "mara", day: 3 },
  question: "Will Mara's bakery open by Day 3?",
  headline: "Opening day",
  subjects: ["mara", "dev"],
  openingProbability: 0.7,
  closeDay: 3,
  status: "open",
};

const world = { ...at(heroWorld(), 600), markets: [market] };

describe("buildTownPrompt", () => {
  const { system, prompt } = buildTownPrompt(world, createAgentsState(world), ["mara", "priya"]);

  it("gives each thinker their own persona, secrets and surroundings", () => {
    expect(prompt).toContain("## mara: Mara");
    expect(prompt).toContain("## priya: Priya");
    expect(prompt).not.toContain("## dev:");
    expect(prompt).toContain("Owes the miller");
    expect(prompt).not.toContain("Has a job offer in the city and means");
    expect(prompt).toContain("here with you: priya, wren");
  });

  it("shows open markets at their opening odds, or the live odds when given", () => {
    expect(prompt).toContain("70% yes");
    const live = buildTownPrompt(world, createAgentsState(world), ["mara"], { "m-1": 0.35 });
    expect(live.prompt).toContain("35% yes");
  });

  it("says when this hour's shift is already worked", () => {
    const worked = structuredClone(world);
    for (const r of worked.residents) if (r.persona.id === "mara") r.lastWorkHour = 10;
    expect(buildTownPrompt(worked, createAgentsState(world), ["mara"]).prompt).toContain("shift this hour: already worked");
    expect(prompt).not.toContain("already worked");
  });

  it("explains the actions in the system part", () => {
    for (const type of ["move", "talk", "work", "buy", "trade", "idle"]) expect(system).toContain(`"${type}"`);
  });

  it("stays under 5000 tokens with four full memories", () => {
    const chatter = Array.from({ length: 200 }, (_, i): WorldEvent => ({
      id: `e-${i}`,
      tick: i,
      day: 1,
      minute: 600,
      type: "business_status_changed",
      residentId: "mara",
      open: true,
    }));
    const long = observe(createAgentsState(world), world, chatter);
    for (const mind of Object.values(long.minds)) mind.memory = mind.memory.map(() => "x".repeat(400));
    const full = buildTownPrompt(world, long, ["mara", "dev", "priya", "juno"]);
    expect(estimateTokens(full.system + full.prompt)).toBeLessThan(5000);
  });
});
