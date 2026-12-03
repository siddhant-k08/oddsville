import type { WorldEvent } from "@oddsville/shared";
import { describe, expect, it } from "vitest";
import { heroWorld } from "./fixtures";
import { AgentsState, attend, createAgentsState, MEMORY_LIMIT, nudge, observe } from "./mind";

const stamp = { id: "e-1", tick: 12, day: 1, minute: 480 };
const talk: WorldEvent = { ...stamp, type: "resident_talked", residentId: "mara", to: "priya", location: "east_homes", text: "Morning!" };

const memory = (state: AgentsState, id: string) => state.minds[id]?.memory ?? [];

describe("memory", () => {
  const world = heroWorld();
  const heard = observe(createAgentsState(world), world, [talk]);

  it("records what was said for the speaker, the listener and bystanders", () => {
    expect(memory(heard, "mara")).toEqual(['Day 1 08:00 You told Priya: "Morning!"']);
    expect(memory(heard, "priya")).toEqual(['Day 1 08:00 Mara told you: "Morning!"']);
    expect(memory(heard, "wren")).toEqual(['Day 1 08:00 Mara told Priya: "Morning!"']);
    expect(memory(heard, "dev")).toEqual([]);
  });

  it("makes the listener want to react", () => {
    expect(heard.minds.priya?.urgent).toBe(true);
    expect(heard.minds.wren?.urgent).toBe(false);
    expect(attend(heard, ["priya"]).minds.priya?.urgent).toBe(false);
  });

  it("tells everyone town news and ignores walking", () => {
    const state = observe(createAgentsState(world), world, [
      { ...stamp, type: "business_status_changed", residentId: "mara", open: true },
      { ...stamp, type: "resident_moved", residentId: "dev", from: "west_homes", to: "market" },
    ]);
    for (const id of Object.keys(state.minds)) expect(memory(state, id)).toHaveLength(1);
  });

  it("keeps a paid answer private to the one who gave it", () => {
    const state = observe(createAgentsState(world), world, [
      { ...stamp, type: "paid_answer", residentId: "dev", questionId: "q-1", commitment: "a".repeat(64) },
    ]);
    expect(memory(state, "dev")).toHaveLength(1);
    expect(memory(state, "mara")).toHaveLength(0);
  });

  it("keeps only the latest memories", () => {
    const many = Array.from({ length: 40 }, (_, i): WorldEvent => ({ ...talk, text: `line ${i}` }));
    const state = observe(createAgentsState(world), world, many);
    expect(memory(state, "mara")).toHaveLength(MEMORY_LIMIT);
    expect(memory(state, "mara").at(-1)).toContain("line 39");
  });

  it("can be nudged, leaves its input alone and survives a restart", () => {
    const state = createAgentsState(world);
    const nudged = nudge(state, "dev");
    expect(nudged.minds.dev?.urgent).toBe(true);
    expect(state.minds.dev?.urgent).toBe(false);
    expect(AgentsState.parse(JSON.parse(JSON.stringify(heard)))).toEqual(heard);
  });
});
