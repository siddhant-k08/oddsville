import { z } from "zod";
import { AnswerMode, AnswerText, SpeechText } from "./action";
import { Day, MarketId, QuestionId, ResidentId, Side } from "./ids";
import { Market, Probability } from "./market";
import { ItemId, LocationId, RelationshipStatus } from "./world";

const Amount = z.number().min(0);
export const Sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);

function event<T extends string, S extends z.ZodRawShape>(type: T, shape: S) {
  return z.object({
    id: z.string().min(1),
    tick: z.number().int().min(0),
    day: Day,
    minute: z.number().int().min(0).max(1439),
    type: z.literal(type),
    ...shape,
  });
}

export const WorldEvent = z.discriminatedUnion("type", [
  event("resident_moved", { residentId: ResidentId, from: LocationId, to: LocationId }),
  event("resident_talked", { residentId: ResidentId, to: ResidentId, location: LocationId, text: SpeechText }),
  event("resident_worked", { residentId: ResidentId, location: LocationId, earned: Amount }),
  event("item_bought", { residentId: ResidentId, item: ItemId, price: Amount }),
  event("rent_paid", { residentId: ResidentId, amount: Amount }),
  event("business_status_changed", { residentId: ResidentId, open: z.boolean() }),
  event("relationship_changed", { a: ResidentId, b: ResidentId, status: RelationshipStatus }),
  // Public before resolution: the commitment only. The answer and mode stay private until the reveal.
  event("paid_answer", { questionId: QuestionId, residentId: ResidentId, commitment: Sha256Hex }),
  event("receipt_revealed", {
    questionId: QuestionId,
    residentId: ResidentId,
    mode: AnswerMode,
    answer: AnswerText,
    salt: z.string().regex(/^[0-9a-f]{32,}$/),
    commitment: Sha256Hex,
  }),
  event("market_opened", { market: Market }),
  event("market_closed", { marketId: MarketId }),
  event("market_resolved", { marketId: MarketId, outcome: Side }),
  event("trade_executed", {
    residentId: ResidentId,
    marketId: MarketId,
    side: Side,
    amount: z.number().positive(),
    priceAfter: Probability,
    txRef: z.string().min(1).optional(),
  }),
]);
export type WorldEvent = z.infer<typeof WorldEvent>;
export type WorldEventType = WorldEvent["type"];
