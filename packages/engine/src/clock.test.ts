import { describe, expect, it } from "vitest";
import { advance, START_CLOCK, TICK_MS, TICKS_PER_DAY } from "./index";

describe("clock", () => {
  it("starts on day 1 at 06:00 and moves 10 minutes a tick", () => {
    expect(START_CLOCK).toEqual({ tick: 0, day: 1, minute: 360 });
    expect(advance(START_CLOCK)).toEqual({ tick: 1, day: 1, minute: 370 });
  });

  it("rolls over at midnight", () => {
    expect(advance({ tick: 107, day: 1, minute: 1430 })).toEqual({ tick: 108, day: 2, minute: 0 });
  });

  it("runs a live day in 2 hours and a broadcast day in about 60 seconds", () => {
    expect(TICK_MS.live * TICKS_PER_DAY).toBe(2 * 60 * 60 * 1000);
    expect(Math.abs(TICK_MS.broadcast * TICKS_PER_DAY - 60_000)).toBeLessThan(500);
  });
});
