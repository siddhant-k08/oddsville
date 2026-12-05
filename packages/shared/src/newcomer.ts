import { z } from "zod";
import { isBlocked } from "./names";
import type { LocationId } from "./world";

/** Jobs a newcomer can take, and where each one works. */
export const JOBS = [
  { id: "baker", label: "Baker's apprentice", workplace: "bakery" },
  { id: "barista", label: "Barista", workplace: "cafe" },
  { id: "trader", label: "Market trader", workplace: "market" },
  { id: "clerk", label: "Town hall clerk", workplace: "town_hall" },
  { id: "gardener", label: "Park gardener", workplace: "park" },
  { id: "driver", label: "Bus driver", workplace: "bus_stop" },
  { id: "musician", label: "Street musician", workplace: "square" },
] as const satisfies readonly { id: string; label: string; workplace: LocationId }[];
export type JobId = (typeof JOBS)[number]["id"];

/** The Kenney characters no founding resident wears. */
export const LOOKS = [
  "character-female-a",
  "character-female-e",
  "character-female-f",
  "character-male-a",
  "character-male-c",
  "character-male-d",
] as const;
export type Look = (typeof LOOKS)[number];

/** Newcomers in town at once. */
export const MAX_NEWCOMERS = 4;

export const MoveIn = z.object({
  name: z.string(),
  job: z.enum(JOBS.map((j) => j.id) as [JobId, ...JobId[]]),
  personality: z.string(),
  look: z.enum(LOOKS),
});
export type MoveIn = z.infer<typeof MoveIn>;

export type Checked<T> = { ok: true; value: T } | { ok: false; reason: string };

/** A newcomer's name doubles as their id and ENS label: 2 to 12 letters, nothing rude. */
/**
 * Where a visitor may send their newcomer. Not the city: "will they be in the city" is a market, and its owner
 * must not be able to decide it.
 */
export const Destination = z.enum(["bakery", "cafe", "square", "town_hall", "market", "park", "bus_stop", "west_homes", "east_homes"]);
export type Destination = z.infer<typeof Destination>;

export function checkNewcomerName(raw: string): Checked<{ name: string; id: string }> {
  const name = raw.trim();
  if (!/^[A-Za-z]{2,12}$/.test(name)) return { ok: false, reason: "Use 2 to 12 letters, no spaces." };
  if (isBlocked(name)) return { ok: false, reason: "Pick another name." };
  return { ok: true, value: { name: name.charAt(0).toUpperCase() + name.slice(1).toLowerCase(), id: name.toLowerCase() } };
}

/** One plain line of visitor text, without quotes that could end a quoted prompt line early. */
function checkLine(raw: string, max: number, what: string): Checked<string> {
  const printable = [...raw].map((c) => (c < " " || c === "\u007f" || c === '"' || c === "`" ? " " : c)).join("");
  const line = printable.replace(/\s+/g, " ").trim();
  if (line.length < 3 || line.length > max) return { ok: false, reason: `${what} in 3 to ${max} characters.` };
  if (isBlocked(line)) return { ok: false, reason: `${what} another way.` };
  return { ok: true, value: line };
}

/** One plain line about who they are. It reaches models only as quoted data. */
export const checkPersonality = (raw: string) => checkLine(raw, 100, "Describe them");

/** A visitor's private word to their newcomer. */
export const checkWhisper = (raw: string) => checkLine(raw, 160, "Say it");

/** How often a visitor may whisper. */
export const WHISPER_EVERY_MS = 60 * 60 * 1000;
