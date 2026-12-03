import { Day } from "@oddsville/shared";
import { z } from "zod";

export const TICK_MINUTES = 10;
export const TICKS_PER_DAY = (24 * 60) / TICK_MINUTES;

/** Real milliseconds per tick. Live: a day takes 2 hours. Broadcast: about 60 seconds. */
export const TICK_MS = {
  live: (2 * 60 * 60 * 1000) / TICKS_PER_DAY,
  broadcast: Math.round(60_000 / TICKS_PER_DAY),
} as const;

export const Clock = z.object({
  tick: z.number().int().min(0),
  day: Day,
  minute: z.number().int().min(0).max(1439),
});
export type Clock = z.infer<typeof Clock>;

export const START_CLOCK: Clock = { tick: 0, day: 1, minute: 6 * 60 };

export function advance(clock: Clock): Clock {
  const minute = clock.minute + TICK_MINUTES;
  return {
    tick: clock.tick + 1,
    day: clock.day + Math.floor(minute / 1440),
    minute: minute % 1440,
  };
}

/** Counts hours since day 1 00:00, to limit things to once an hour. */
export function hourOf(clock: Clock): number {
  return (clock.day - 1) * 24 + Math.floor(clock.minute / 60);
}
