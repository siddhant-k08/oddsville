import { tick, type Decisions, type World } from "@oddsville/engine";
import type { WorldEvent } from "@oddsville/shared";
import type { Llm } from "../llm/client";
import { attend, observe, type AgentsState } from "./mind";
import { dueResidents } from "./triggers";
import { townTurn } from "./turn";

/**
 * Runs the town offline, waiting for each model call. Decisions take effect on the next tick.
 * The world service has its own loop that never waits.
 */
export async function simulate(llm: Llm, start: World, minds: AgentsState, ticks: number) {
  let world = start;
  let state = minds;
  let decisions: Decisions = {};
  let turns = 0;
  const events: WorldEvent[] = [];
  for (let i = 0; i < ticks; i++) {
    const result = tick(world, decisions);
    world = result.world;
    state = observe(state, world, result.events);
    events.push(...result.events);
    decisions = {};
    const due = dueResidents(world, state);
    if (due.length === 0 || llm.status().exhausted) continue;
    state = attend(state, due);
    decisions = (await townTurn(llm, world, state, due)).decisions;
    turns++;
  }
  return { world, state, events, turns };
}
