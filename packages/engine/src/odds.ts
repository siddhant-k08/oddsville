import type { Market, MarketCondition } from "@oddsville/shared";
import { outsiderView, planTrips } from "./drivers";
import { createRng, seedFrom } from "./rng";
import { findResident, type World } from "./state";
import { step } from "./tick";

export const SIM_RUNS = 200;
/** The Gazette only opens a market whose simulated odds fall inside this band: a real question, not a sure thing. */
export const ODDS_BAND = { min: 0.15, max: 0.85 } as const;

const stub = (condition: MarketCondition, closeDay: number): Market => ({
  id: "m-0",
  question: "simulated",
  headline: "simulated",
  subjects: [],
  condition,
  closeDay,
  openingProbability: 0.5,
  status: "open",
});

/**
 * The town's odds for a question, by code alone: the share of `runs` simulated futures in which it comes out YES.
 * Each future runs the rules (routines, chance, the story drivers at their public chances) with no model and no
 * secrets, from the town as it is now. Deterministic for a given world.
 */
export function simulateOdds(world: World, condition: MarketCondition, closeDay: number, runs = SIM_RUNS): number {
  if (nothingLeadsThere(world, condition)) return 0;
  const start = outsiderView(world);
  let yes = 0;
  for (let run = 0; run < runs; run++) {
    const future: World = structuredClone({ ...start, markets: [stub(condition, closeDay)] });
    // Each future draws its own plans: the real ones are not for outsiders to know.
    const rng = createRng(seedFrom(`${world.rng}/${run}`));
    planTrips(future, rng);
    future.rng = rng.state;
    while (future.markets[0]?.status === "open") step(future, {});
    if (future.markets[0]?.outcome === "yes") yes += 1;
  }
  return yes / runs;
}

/**
 * A trip with no cause: the resident's routine never goes there, no driver can send them and they are not gone.
 * By the rules they end every day elsewhere, so there is nothing to simulate.
 */
function nothingLeadsThere(world: World, condition: MarketCondition): boolean {
  if (condition.kind !== "resident_location") return false;
  const resident = findResident(world, condition.residentId);
  if (!resident || resident.newcomer?.leaving || world.gone.includes(condition.residentId)) return false;
  if (resident.persona.routine.some((s) => s.at === condition.location)) return false;
  if (condition.location !== "city") return true;
  return !world.drivers.some((d) => d.kind === "trips" || (d.kind === "leave" && d.residentId === condition.residentId));
}

/** Whether simulated odds make a market worth opening. */
export const inBand = (odds: number) => odds >= ODDS_BAND.min && odds <= ODDS_BAND.max;
