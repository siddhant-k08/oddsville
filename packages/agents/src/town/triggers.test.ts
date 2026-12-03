import { describe, expect, it } from "vitest";
import { at, heroWorld } from "./fixtures";
import { createAgentsState, nudge } from "./mind";
import { dueResidents, MAX_PER_TURN } from "./triggers";

const world = heroWorld();
const calm = createAgentsState(world);

describe("dueResidents", () => {
  it("only thinks on the hour and half hour", () => {
    expect(dueResidents(at(world, 600 + 10), calm)).toEqual([]);
  });

  it("splits the hourly check-in between the two slots", () => {
    const onHour = dueResidents(at(world, 600), calm);
    const onHalf = dueResidents(at(world, 630), calm);
    expect(onHour).toHaveLength(3);
    expect(onHalf).toHaveLength(3);
    expect(new Set([...onHour, ...onHalf]).size).toBe(6);
  });

  it("lets sleepers sleep, even when nudged", () => {
    expect(dueResidents(at(world, 120), nudge(calm, "mara"))).toEqual([]);
  });

  it("serves those who must react first, up to the limit", () => {
    const state = ["dev", "wren", "hollis"].reduce(nudge, calm);
    const due = dueResidents(at(world, 600), state);
    expect(due.slice(0, 3)).toEqual(["dev", "wren", "hollis"]);
    expect(due).toHaveLength(MAX_PER_TURN);
    expect(new Set(due).size).toBe(MAX_PER_TURN);
  });
});
