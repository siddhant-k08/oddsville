import type { MarketCondition, Side } from "@oddsville/shared";
import { findResident, relationshipOf, type World } from "./state";

/** Settles a market from the town's own state. Plain code: no model is ever asked. */
export function resolveCondition(world: World, condition: MarketCondition): Side {
  const holds = (): boolean => {
    switch (condition.kind) {
      case "business_open":
        return world.businesses.some((b) => b.ownerId === condition.residentId && b.open);
      case "relationship_status":
        return relationshipOf(world, condition.a, condition.b) === condition.status;
      case "resident_location":
        return findResident(world, condition.residentId)?.location === condition.location;
    }
  };
  return holds() ? "yes" : "no";
}
