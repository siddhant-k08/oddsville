import { LocationId, Probability, ResidentId } from "@oddsville/shared";
import { z } from "zod";
import { emit, type Context } from "./context";
import type { Rng } from "./rng";
import type { World } from "./state";

/**
 * What moves the town's stories besides the residents' own choices. Each is rolled once at the start of every
 * day from the town's seeded generator, and each is public in the scenario file. A leave driver has two chances:
 * the true one the town rolls, and the one the town believes, which the public pricer uses. The gap between them
 * is what an insider knows.
 */
export const Driver = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("leave"),
    residentId: ResidentId,
    /** The true chance of leaving at the start of day 2, 3, ...; the last one repeats. */
    chanceByDay: z.array(Probability).min(1),
    /** What the town believes: the same chance every day. */
    publicChance: Probability,
    note: z.string().min(1),
  }),
  z.object({
    kind: z.literal("supply"),
    location: LocationId,
    /** The chance the day's delivery arrives. Without it, work there that day does not count toward opening. */
    chance: Probability,
    /** An open business shuts for the day it misses a delivery, and needs this many shifts to open again. */
    reopenShifts: z.number().int().min(1).optional(),
    note: z.string().min(1),
  }),
  z.object({
    kind: z.literal("trips"),
    /** Each resident's chance of planning a day in the city, rolled two days ahead and told to nobody in public. */
    chance: Probability,
    note: z.string().min(1),
  }),
]);
export type Driver = z.infer<typeof Driver>;

const chanceOn = (chances: number[], day: number) => chances[Math.min(day - 2, chances.length - 1)] ?? 0;

/** How far ahead residents make their plans. The Gazette's questions close this far out. */
export const PLAN_AHEAD = 2;

export const onTrip = (world: World, residentId: string) => world.trips.some((t) => t.residentId === residentId && t.day === world.clock.day);

/**
 * Draws the trips for every day not yet planned, up to two days ahead. A traveller may let one person close to
 * them know. Nothing is published: that knowledge is what a tip sells.
 */
export function planTrips(world: World, rng: Rng): void {
  world.trips = world.trips.filter((t) => t.day >= world.clock.day);
  const drivers = world.drivers.flatMap((d) => (d.kind === "trips" ? [d] : []));
  const last = world.clock.day + PLAN_AHEAD;
  for (let day = Math.max(world.plannedThrough, world.clock.day) + 1; day <= last; day++) {
    for (const driver of drivers) {
      for (const resident of world.residents) {
        const { id, relationships } = resident.persona;
        if (world.gone.includes(id) || resident.newcomer?.leaving || rng.next() >= driver.chance) continue;
        const close = relationships.filter((r) => r.status !== "rivals" && !world.gone.includes(r.residentId));
        const confidant = close[Math.floor(rng.next() * close.length)]?.residentId;
        world.trips.push({ residentId: id, day, ...(confidant ? { confidant } : {}) });
      }
    }
  }
  world.plannedThrough = Math.max(world.plannedThrough, last);
}

/** What one resident knows about days in the city: their own plans, and any told to them. Empty without the driver. */
export function plansKnownTo(world: World, residentId: string): string[] {
  if (!world.drivers.some((d) => d.kind === "trips") || world.gone.includes(residentId)) return [];
  const nameOf = (id: string) => world.residents.find((r) => r.persona.id === id)?.persona.name ?? id;
  const when = (day: number) => (day === world.clock.day ? "today" : `Day ${day}`);
  const upcoming = world.trips.filter((t) => t.day >= world.clock.day);
  const own = upcoming.filter((t) => t.residentId === residentId).map((t) => when(t.day));
  const through = world.plannedThrough;
  return [
    own.length > 0
      ? `you will spend all of ${own.join(" and ")} in the city; up to the end of Day ${through} you have no other trip planned`
      : `you have no trip to the city planned up to the end of Day ${through}`,
    ...upcoming.filter((t) => t.confidant === residentId).map((t) => `${nameOf(t.residentId)} told you privately that they will spend all of ${when(t.day)} in the city`),
  ];
}

/** Rolls every driver for the day that just began. Day 1 has no roll: the town starts as written. */
export function rollDrivers(ctx: Context): void {
  const { world, rng } = ctx;
  world.shortages = [];
  for (const driver of world.drivers) {
    if (driver.kind === "leave") {
      if (world.gone.includes(driver.residentId)) continue;
      if (rng.next() < chanceOn(driver.chanceByDay, world.clock.day)) {
        world.gone.push(driver.residentId);
        emit(ctx, { type: "resident_set_off", residentId: driver.residentId, to: "city" });
      }
    } else if (driver.kind === "supply" && rng.next() >= driver.chance) {
      world.shortages.push(driver.location);
      emit(ctx, { type: "delivery_missed", location: driver.location });
      const business = world.businesses.find((b) => b.location === driver.location);
      if (business?.open && driver.reopenShifts) {
        business.open = false;
        business.shifts = Math.max(0, business.shiftsNeeded - driver.reopenShifts);
        emit(ctx, { type: "business_status_changed", residentId: business.ownerId, open: false });
      }
    }
  }
  planTrips(world, rng);
}

/** The town as an outsider sees it: every leave driver at its public chance, and nobody's plans beyond today. */
export function outsiderView(world: World): World {
  return {
    ...world,
    trips: world.trips.filter((t) => t.day <= world.clock.day),
    plannedThrough: world.clock.day,
    drivers: world.drivers.map((d) => (d.kind === "leave" ? { ...d, chanceByDay: [d.publicChance] } : d)),
  };
}
