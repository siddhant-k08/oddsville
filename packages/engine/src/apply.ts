import type { LocationId, TownAction } from "@oddsville/shared";
import { emit, type Context } from "./context";
import { buy, work } from "./economy";
import { nextHop } from "./map";
import { findResident, type Resident } from "./state";

function walk(ctx: Context, resident: Resident, to: LocationId): string | null {
  const from = resident.location;
  if (from === to) return "already there";
  resident.location = nextHop(from, to);
  emit(ctx, { type: "resident_moved", residentId: resident.persona.id, from, to: resident.location });
  return null;
}

/** Applies one valid action. Returns why it was refused, or null when it happened. */
export function apply(ctx: Context, resident: Resident, action: TownAction): string | null {
  switch (action.type) {
    case "move":
      return walk(ctx, resident, action.to);
    case "talk": {
      const listener = findResident(ctx.world, action.to);
      if (!listener) return "no such resident to talk to";
      if (listener === resident) return "cannot talk to themself";
      if (listener.location !== resident.location) return "the listener is somewhere else";
      emit(ctx, {
        type: "resident_talked",
        residentId: resident.persona.id,
        to: action.to,
        location: resident.location,
        text: action.text,
      });
      return null;
    }
    case "work":
      return work(ctx, resident);
    case "buy":
      return buy(ctx, resident, action.item);
    case "trade": {
      const market = ctx.world.markets.find((m) => m.id === action.marketId);
      if (market?.status !== "open") return "that market is not open";
      const { marketId, side, amount } = action;
      ctx.effects.push({ type: "trade", residentId: resident.persona.id, marketId, side, amount });
      return null;
    }
    case "idle":
      return null;
  }
}
