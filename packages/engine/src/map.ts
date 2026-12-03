import type { LocationId } from "@oddsville/shared";

/** The town as a graph of roads. The engine never sees coordinates. */
export const MAP: Record<LocationId, readonly LocationId[]> = {
  west_homes: ["market", "bakery"],
  bakery: ["west_homes", "square", "market"],
  square: ["bakery", "town_hall", "cafe", "bus_stop"],
  town_hall: ["square"],
  cafe: ["square", "park", "east_homes"],
  market: ["west_homes", "bakery", "bus_stop"],
  bus_stop: ["market", "square", "park", "city"],
  park: ["bus_stop", "cafe", "east_homes"],
  east_homes: ["park", "cafe"],
  city: ["bus_stop"],
};

/** First road to take on a shortest route. Returns `from` when already there. */
export function nextHop(from: LocationId, to: LocationId): LocationId {
  if (from === to) return from;
  const firstStep = new Map<LocationId, LocationId>();
  const queue: LocationId[] = [from];
  for (const at of queue) {
    for (const next of MAP[at]) {
      if (next === from || firstStep.has(next)) continue;
      const step = firstStep.get(at) ?? next;
      if (next === to) return step;
      firstStep.set(next, step);
      queue.push(next);
    }
  }
  throw new Error(`no route from ${from} to ${to}`);
}
