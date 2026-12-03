import type { RoutineStep, TownAction } from "@oddsville/shared";
import { hourOf } from "./clock";
import type { Context } from "./context";
import { ITEMS } from "./economy";
import type { Resident } from "./state";

const COFFEE_CHANCE = 0.15;

/** The routine step in force. Before the first step of the day, the last one still applies. */
export function activeStep(routine: RoutineStep[], minute: number): RoutineStep {
  const hour = Math.floor(minute / 60);
  const step = routine.findLast((s) => s.hour <= hour) ?? routine.at(-1);
  if (!step) throw new Error("empty routine");
  return step;
}

/** What a resident does when no model decided for them this tick. */
export function ruleAction(ctx: Context, resident: Resident): TownAction {
  const { persona } = resident;
  const block = activeStep(persona.routine, ctx.world.clock.minute);
  if (resident.errand && resident.errand.blockHour !== block.hour) delete resident.errand;

  const target = resident.errand?.to ?? block.at;
  if (resident.location !== target) return { type: "move", to: target };

  if (block.activity === "work" && resident.location === persona.workplace) {
    if (resident.lastWorkHour !== hourOf(ctx.world.clock)) return { type: "work" };
  }
  if (block.activity === "social" && resident.location === ITEMS.coffee.at) {
    if (ctx.rng.next() < COFFEE_CHANCE && resident.money >= ITEMS.coffee.price) {
      return { type: "buy", item: "coffee" };
    }
  }
  return { type: "idle" };
}
