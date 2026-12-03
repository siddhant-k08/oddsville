import { z } from "zod";
import { Day, MarketId, ResidentId, Side } from "./ids";
import { LocationId, RelationshipStatus } from "./world";

/** Every condition must be checkable by code from world state. The resolver never asks a model. */
export const MarketCondition = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("business_open"), residentId: ResidentId, day: Day }),
    z.object({
      kind: z.literal("relationship_status"),
      a: ResidentId,
      b: ResidentId,
      status: RelationshipStatus,
    }),
    z.object({ kind: z.literal("resident_location"), residentId: ResidentId, location: LocationId }),
  ])
  .refine((c) => c.kind !== "relationship_status" || c.a !== c.b, "needs two different residents");
export type MarketCondition = z.infer<typeof MarketCondition>;

export const MarketTemplate = z.object({
  condition: MarketCondition,
  question: z.string().trim().min(1).max(140),
  subjects: z.array(ResidentId).min(1),
  closeDay: Day,
});
export type MarketTemplate = z.infer<typeof MarketTemplate>;

export const Probability = z.number().min(0).max(1);

export const Market = MarketTemplate.extend({
  id: MarketId,
  headline: z.string().trim().min(1).max(140),
  openingProbability: z.number().min(0.05).max(0.95),
  status: z.enum(["open", "closed", "resolved"]),
  openedDay: Day.optional(),
  outcome: Side.optional(),
}).refine((m) => (m.status === "resolved") === (m.outcome !== undefined), "only resolved markets have an outcome");
export type Market = z.infer<typeof Market>;
