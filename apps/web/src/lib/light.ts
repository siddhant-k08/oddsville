const DAWN = [5 * 60 + 30, 7 * 60] as const;
const DUSK = [18 * 60 + 30, 20 * 60] as const;

const smooth = (t: number) => t * t * (3 - 2 * t);

/** How much daylight there is at a minute of the day: 0 at night, 1 by day, smooth at dawn and dusk. */
export function daylight(minute: number): number {
  if (minute >= DAWN[1] && minute <= DUSK[0]) return 1;
  if (minute > DAWN[0] && minute < DAWN[1]) return smooth((minute - DAWN[0]) / (DAWN[1] - DAWN[0]));
  if (minute > DUSK[0] && minute < DUSK[1]) return smooth(1 - (minute - DUSK[0]) / (DUSK[1] - DUSK[0]));
  return 0;
}

/** Mixes two #rrggbb colours. */
export function mix(from: string, to: string, t: number): string {
  const channel = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  const parts = [0, 1, 2].map((i) => Math.round(channel(from, i) + (channel(to, i) - channel(from, i)) * t));
  return `#${parts.map((p) => p.toString(16).padStart(2, "0")).join("")}`;
}
