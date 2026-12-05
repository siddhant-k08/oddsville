import { TownAction } from "@oddsville/shared";
import { apply } from "./apply";
import { advance } from "./clock";
import { emit, type Context } from "./context";
import { chargeRent } from "./economy";
import { onTrip, rollDrivers } from "./drivers";
import { closeMarkets } from "./markets";
import { leaveTown } from "./newcomer";
import { createRng } from "./rng";
import { activeStep, ruleAction } from "./rules";
import { findResident, type Resident, type World } from "./state";

/** How long a newcomer stays where their visitor sent them: six hours of town time. */
export const SENT_TICKS = 36;

/** Model decisions for this tick, by resident id. They are validated here. */
export type Decisions = Record<string, unknown>;

/** A partnership does not survive one partner ending the day in the city. */
function strainPartnerships(ctx: Context): void {
  for (const [key, status] of Object.entries(ctx.world.relationships)) {
    if (status !== "partners") continue;
    const [a = "", b = ""] = key.split("|");
    const away = [a, b].filter((id) => findResident(ctx.world, id)?.location === "city");
    if (away.length !== 1) continue;
    ctx.world.relationships[key] = "rivals";
    emit(ctx, { type: "relationship_changed", a, b, status: "rivals" });
  }
}

function decide(ctx: Context, resident: Resident, decision: unknown): void {
  const residentId = resident.persona.id;
  const parsed = TownAction.safeParse(decision);
  if (!parsed.success) {
    ctx.rejected.push({ residentId, reason: "not a valid action" });
    return;
  }
  const action = parsed.data;
  const refusal = apply(ctx, resident, action);
  if (refusal) {
    ctx.rejected.push({ residentId, reason: refusal });
  } else if (action.type === "move") {
    const blockHour = activeStep(resident.persona.routine, ctx.world.clock.minute).hour;
    resident.errand = { to: action.to, blockHour };
  }
}

/**
 * Advances the town by one tick. Pure: the same world and decisions always give the same result.
 * A resident with a decision does that (or nothing, if it is not allowed); the rest follow their routine.
 */
export function tick(world: World, decisions: Decisions) {
  return step(structuredClone(world), decisions);
}

/** One tick on a world the caller owns: it is changed in place. Simulations use this to skip a copy per tick. */
export function step(draft: World, decisions: Decisions) {
  const rng = createRng(draft.rng);
  const ctx: Context = { world: draft, rng, events: [], effects: [], rejected: [] };

  const yesterday = draft.clock.day;
  draft.clock = advance(draft.clock);
  if (draft.clock.day !== yesterday) {
    chargeRent(ctx);
    strainPartnerships(ctx);
    // Settled on the town as the day left it, before anyone moves.
    closeMarkets(ctx);
    rollDrivers(ctx);
  }

  for (const resident of draft.residents) {
    // Leaving for good, gone, or on a planned day in the city: they go there whatever else was decided.
    if (resident.newcomer?.leaving || draft.gone.includes(resident.persona.id) || onTrip(draft, resident.persona.id)) {
      if (resident.location !== "city") apply(ctx, resident, { type: "move", to: "city" });
    } else if (resident.sent && draft.clock.tick <= resident.sent.until) {
      // Their visitor's word beats the routine and the model's wandering; anything else the model decides stands.
      const decision = decisions[resident.persona.id] as { type?: unknown } | undefined;
      if (resident.location !== resident.sent.to) apply(ctx, resident, { type: "move", to: resident.sent.to });
      else if (decision && decision.type !== "move") decide(ctx, resident, decision);
    } else if (Object.hasOwn(decisions, resident.persona.id)) {
      delete resident.sent;
      decide(ctx, resident, decisions[resident.persona.id]);
    } else {
      delete resident.sent;
      apply(ctx, resident, ruleAction(ctx, resident));
    }
  }
  for (const residentId of Object.keys(decisions)) {
    if (!findResident(draft, residentId)) ctx.rejected.push({ residentId, reason: "no such resident" });
  }

  leaveTown(ctx);
  draft.rng = rng.state;
  return { world: draft, events: ctx.events, effects: ctx.effects, rejected: ctx.rejected };
}
