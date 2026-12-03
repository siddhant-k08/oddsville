import { z } from "zod";

/** Lowercase slug, so every resident id can also be an ENS label. */
export const ResidentId = z.string().regex(/^[a-z][a-z0-9-]{1,31}$/);
export type ResidentId = z.infer<typeof ResidentId>;

export const MarketId = z.string().min(1);
export const QuestionId = z.string().min(1);

export const Day = z.number().int().min(1);
export const Side = z.enum(["yes", "no"]);
export type Side = z.infer<typeof Side>;
