import type { Side, WorldEvent } from "@oddsville/shared";
import type { Rng } from "./rng";
import type { World } from "./state";

type WithoutStamp<E> = E extends unknown ? Omit<E, "id" | "tick" | "day" | "minute"> : never;
export type EventBody = WithoutStamp<WorldEvent>;

/** Work the engine cannot do itself. Trades only become events once the chain confirms them. */
export type Effect = { type: "trade"; residentId: string; marketId: string; side: Side; amount: number };

export type Rejection = { residentId: string; reason: string };

/** A private working copy of the world for the length of one tick. */
export type Context = {
  world: World;
  rng: Rng;
  events: WorldEvent[];
  effects: Effect[];
  rejected: Rejection[];
};

export function emit(ctx: Context, body: EventBody): void {
  const { tick, day, minute } = ctx.world.clock;
  ctx.events.push({ id: `e-${ctx.world.nextEventId++}`, tick, day, minute, ...body });
}
