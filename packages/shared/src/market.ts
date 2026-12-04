import { z } from "zod";
import { Day, MarketId, ResidentId, Side } from "./ids";
import { LocationId, placeName, RelationshipStatus } from "./world";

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

/** The visitor who asked for a market: their name, guest wallet and when. */
export const SuggestedBy = z.object({
  name: z.string().trim().min(1).max(40),
  address: z.string().regex(/^0x[0-9a-f]{40}$/),
  at: z.string().datetime(),
});
export type SuggestedBy = z.infer<typeof SuggestedBy>;

/** A visitor's market, built from the same templates the Gazette uses. Code writes the question. */
export const Suggestion = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("business_open"), residentId: ResidentId, closeDay: Day }),
  // Only partners can change (they split up as rivals), so only those two outcomes are open questions.
  z.object({ kind: z.literal("relationship_status"), a: ResidentId, b: ResidentId, status: z.enum(["partners", "rivals"]), closeDay: Day }),
  z.object({ kind: z.literal("resident_location"), residentId: ResidentId, location: LocationId, closeDay: Day }),
]);
export type Suggestion = z.infer<typeof Suggestion>;

/** The question a suggestion opens, worded the same on the page and in the town. */
export function suggestionQuestion(s: Suggestion, nameOf: (id: string) => string, business = "business"): string {
  switch (s.kind) {
    case "business_open":
      return `Will ${nameOf(s.residentId)}'s ${business} open by the end of Day ${s.closeDay}?`;
    case "relationship_status":
      return s.status === "partners"
        ? `Will ${nameOf(s.a)} and ${nameOf(s.b)} still be partners at the end of Day ${s.closeDay}?`
        : `Will ${nameOf(s.a)} and ${nameOf(s.b)} have split up by the end of Day ${s.closeDay}?`;
    case "resident_location":
      return `Will ${nameOf(s.residentId)} be ${placeName(s.location)} at the end of Day ${s.closeDay}?`;
  }
}

export const Probability = z.number().min(0).max(1);

export const Market = MarketTemplate.extend({
  id: MarketId,
  headline: z.string().trim().min(1).max(140),
  openingProbability: z.number().min(0.05).max(0.95),
  status: z.enum(["open", "closed", "resolved"]),
  openedDay: Day.optional(),
  outcome: Side.optional(),
  suggestedBy: SuggestedBy.optional(),
  /** Called off by the town's admin: closed for good and never resolved. */
  cancelled: z.boolean().optional(),
}).refine((m) => (m.status === "resolved") === (m.outcome !== undefined), "only resolved markets have an outcome");
export type Market = z.infer<typeof Market>;
