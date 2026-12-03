import { z } from "zod";

export const LocationId = z.enum([
  "bakery",
  "cafe",
  "square",
  "town_hall",
  "market",
  "park",
  "bus_stop",
  "city",
  "west_homes",
  "east_homes",
]);
export type LocationId = z.infer<typeof LocationId>;

export const ItemId = z.enum(["bread", "coffee", "pie"]);
export type ItemId = z.infer<typeof ItemId>;

export const RelationshipStatus = z.enum(["strangers", "friends", "partners", "rivals", "family"]);
export type RelationshipStatus = z.infer<typeof RelationshipStatus>;
