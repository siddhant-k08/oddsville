import type { WorldEvent } from "@oddsville/shared";
import { tick, type Decisions, type World } from "../index";

export function run(world: World, ticks: number, decide: (w: World) => Decisions = () => ({})) {
  const events: WorldEvent[] = [];
  let current = world;
  for (let i = 0; i < ticks; i++) {
    const result = tick(current, decide(current));
    current = result.world;
    events.push(...result.events);
  }
  return { world: current, events };
}

export function resident(world: World, id: string) {
  const found = world.residents.find((r) => r.persona.id === id);
  if (!found) throw new Error(`no resident ${id}`);
  return found;
}

export function bakery(world: World) {
  const found = world.businesses.find((b) => b.location === "bakery");
  if (!found) throw new Error("no bakery");
  return found;
}

/** Puts a resident somewhere without walking, to set up a case. */
export function place(world: World, id: string, location: World["residents"][number]["location"]): World {
  const next = structuredClone(world);
  resident(next, id).location = location;
  return next;
}
