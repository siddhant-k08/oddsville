import { LocationId, Market, Persona, RelationshipStatus, ResidentId } from "@oddsville/shared";
import { z } from "zod";
import { Clock, START_CLOCK } from "./clock";
import { Driver, planTrips } from "./drivers";
import { createRng, seedFrom } from "./rng";

export const BusinessConfig = z.object({
  location: LocationId,
  ownerId: ResidentId,
  staff: z.array(ResidentId).min(1),
  /** Work shifts the staff must put in before it opens. */
  shiftsNeeded: z.number().int().min(1),
  open: z.boolean(),
});

export const WorldConfig = z.object({
  seed: z.string().min(1),
  personas: z.array(Persona).min(1),
  businesses: z.array(BusinessConfig),
  drivers: z.array(Driver).default([]),
  /** Which run of the town this is; a new season starts again at Day 1. */
  season: z.number().int().min(1).default(1),
  scenarioId: z.string().min(1).default("custom"),
});
export type WorldConfig = z.infer<typeof WorldConfig>;

export const Resident = z.object({
  persona: Persona,
  location: LocationId,
  money: z.number().min(0),
  /** A place the resident chose to go. It overrides the routine until the current block ends. */
  errand: z.object({ to: LocationId, blockHour: z.number().int() }).optional(),
  lastWorkHour: z.number().int(),
  /** A visitor sent their newcomer somewhere; they stay there until this tick. */
  sent: z.object({ to: LocationId, until: z.number().int() }).optional(),
  /** A visitor's resident: who made them, how they look, when they came. */
  newcomer: z
    .object({
      by: z.string(),
      address: z.string(),
      look: z.string(),
      arrivedDay: z.number().int().min(1),
      /** Making room for someone newer: they walk to the city and leave. */
      leaving: z.boolean().optional(),
    })
    .optional(),
});
export type Resident = z.infer<typeof Resident>;

/** Everything the town needs to carry on after a restart. Plain JSON. */
export const World = z.object({
  clock: Clock,
  rng: z.number().int().min(0),
  nextEventId: z.number().int().min(1),
  residents: z.array(Resident),
  businesses: z.array(BusinessConfig.extend({ shifts: z.number().int().min(0) })),
  relationships: z.record(z.string(), RelationshipStatus),
  markets: z.array(Market),
  /** Newcomers who left town. Their wallets still count on the leaderboard. */
  departed: z.array(z.object({ id: ResidentId, name: z.string(), by: z.string() })).default([]),
  /** The story drivers from the scenario, rolled at the start of every day. */
  drivers: z.array(Driver).default([]),
  /** Residents a leave driver sent to the city for good. */
  gone: z.array(ResidentId).default([]),
  /** Planned days in the city, private until they happen, and the last day plans have been drawn for. */
  trips: z.array(z.object({ residentId: ResidentId, day: z.number().int().min(1), confidant: ResidentId.optional() })).default([]),
  plannedThrough: z.number().int().min(0).default(0),
  /** Businesses whose delivery did not come today. */
  shortages: z.array(LocationId).default([]),
});
export type World = z.infer<typeof World>;

export const pairKey = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);

export function relationshipOf(world: World, a: string, b: string): RelationshipStatus {
  return world.relationships[pairKey(a, b)] ?? "strangers";
}

export const findResident = (world: World, id: string): Resident | undefined =>
  world.residents.find((r) => r.persona.id === id);

export function createWorld(input: z.input<typeof WorldConfig>): World {
  const config = WorldConfig.parse(input);
  const ids = new Set(config.personas.map((p) => p.id));
  if (ids.size !== config.personas.length) throw new Error("duplicate resident id");
  const known = (id: string) => {
    if (!ids.has(id)) throw new Error(`unknown resident ${id}`);
  };

  const relationships: World["relationships"] = {};
  for (const persona of config.personas) {
    for (const { residentId, status } of persona.relationships) {
      known(residentId);
      const key = pairKey(persona.id, residentId);
      if (relationships[key] && relationships[key] !== status) {
        throw new Error(`two views of the relationship ${key}`);
      }
      relationships[key] = status;
    }
  }
  for (const business of config.businesses) [business.ownerId, ...business.staff].forEach(known);
  for (const driver of config.drivers) if (driver.kind === "leave") known(driver.residentId);

  const world: World = {
    clock: START_CLOCK,
    rng: seedFrom(config.seed),
    nextEventId: 1,
    residents: config.personas.map((persona) => ({
      persona,
      location: persona.home,
      money: persona.startingMoney,
      lastWorkHour: -1,
    })),
    businesses: config.businesses.map((business) => ({ ...business, shifts: 0 })),
    relationships,
    markets: [],
    departed: [],
    drivers: config.drivers,
    gone: [],
    shortages: [],
    trips: [],
    plannedThrough: 0,
  };
  const rng = createRng(world.rng);
  planTrips(world, rng);
  world.rng = rng.state;
  return world;
}
