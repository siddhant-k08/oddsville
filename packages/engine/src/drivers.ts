import { LocationId, Probability, ResidentId } from "@oddsville/shared";
import { z } from "zod";
import { emit, type Context } from "./context";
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
    note: z.string().min(1),
  }),
]);
export type Driver = z.infer<typeof Driver>;

const chanceOn = (chances: number[], day: number) => chances[Math.min(day - 2, chances.length - 1)] ?? 0;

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
    } else if (rng.next() >= driver.chance) {
      world.shortages.push(driver.location);
      emit(ctx, { type: "delivery_missed", location: driver.location });
    }
  }
}

/** The town as an outsider sees it: every leave driver at its public chance. */
export function outsiderView(world: World): World {
  return {
    ...world,
    drivers: world.drivers.map((d) => (d.kind === "leave" ? { ...d, chanceByDay: [d.publicChance] } : d)),
  };
}
