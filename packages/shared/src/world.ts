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

const PLACES: Partial<Record<LocationId, string>> = {
  city: "in the city",
  west_homes: "in West Homes",
  east_homes: "in East Homes",
  town_hall: "at the town hall",
  bus_stop: "at the bus stop",
};
/** Where someone is, as a sentence ends: "in the city", "at the bakery". */
export const placeName = (location: LocationId) => PLACES[location] ?? `at the ${location}`;

export const ItemId = z.enum(["bread", "coffee", "pie"]);
export type ItemId = z.infer<typeof ItemId>;

export const RelationshipStatus = z.enum(["strangers", "friends", "partners", "rivals", "family"]);
export type RelationshipStatus = z.infer<typeof RelationshipStatus>;
