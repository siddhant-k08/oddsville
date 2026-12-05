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
  // The first message of a town started from scratch. A season restarts the town at Day 1 with new contracts.
  event("season_started", { season: z.number().int().min(1), scenario: z.string().min(1) }),
  // A visitor's newcomer moved in. Their name, job and look are public; their persona is not.
  event("resident_arrived", {
    residentId: ResidentId,
    name: z.string().min(1).max(12),
    job: z.string().min(1),
    home: LocationId,
    look: z.string().min(1),
    by: z.string().min(1).max(24),
  }),
  // A newcomer who made room for someone newer reached the city and left town.
  event("resident_left", { residentId: ResidentId, name: z.string().min(1).max(12), by: z.string().min(1).max(24) }),
  // A story driver fired: the resident set off for good, for the city.
  event("resident_set_off", { residentId: ResidentId, to: LocationId }),
  // A story driver fired: a business's delivery did not come today, so work there does not count toward opening.
  event("delivery_missed", { location: LocationId }),
  event("resident_moved", { residentId: ResidentId, from: LocationId, to: LocationId }),
  event("resident_talked", { residentId: ResidentId, to: ResidentId, location: LocationId, text: SpeechText }),
  event("resident_worked", { residentId: ResidentId, location: LocationId, earned: Amount }),
  event("item_bought", { residentId: ResidentId, item: ItemId, price: Amount }),
  event("rent_paid", { residentId: ResidentId, amount: Amount }),
  event("business_status_changed", { residentId: ResidentId, open: z.boolean() }),
  event("relationship_changed", { a: ResidentId, b: ResidentId, status: RelationshipStatus }),
  // Public before resolution: the commitment only. The answer and mode stay private until the reveal.
  event("paid_answer", { questionId: QuestionId, residentId: ResidentId, commitment: Sha256Hex, marketId: MarketId.optional() }),
  // The broker's decision on a market's Hedera pool, made by a model within limits code enforces.
  event("defi_decision", {
    residentId: ResidentId,
    marketId: MarketId,
    action: z.enum(["buy_yes", "buy_no", "hold"]),
    amount: z.number().min(0),
    reason: z.string().min(1).max(200),
    price: z.number().min(0).max(1),
    priceAfter: z.number().min(0).max(1).optional(),
    tipFrom: ResidentId.optional(),
    tipQuestionId: QuestionId.optional(),
    txRef: z.string().min(1).optional(),
    /** When code held against the model's wish: why. */
    heldBy: z.string().min(1).max(60).optional(),
  }),
  // A tip's call was wrong, or its market was called off: the price went back to whoever paid.
  event("tip_refunded", {
    questionId: QuestionId,
    residentId: ResidentId,
    marketId: MarketId,
    to: z.string().min(1),
    amount: z.string().min(1),
    asset: z.string().min(1),
    ref: z.string().min(1),
  }),
  event("receipt_revealed", {
    questionId: QuestionId,
    residentId: ResidentId,
    mode: AnswerMode,
    answer: AnswerText,
    salt: z.string().regex(/^[0-9a-f]{32,}$/),
    commitment: Sha256Hex,
  }),
  event("market_opened", { market: Market }),
  event("market_closed", { marketId: MarketId, cancelled: z.boolean().optional() }),
  event("market_resolved", { marketId: MarketId, outcome: Side }),
  event("trade_executed", {
    residentId: ResidentId,
    marketId: MarketId,
    side: Side,
    amount: z.number().positive(),
    priceAfter: Probability,
    txRef: z.string().min(1).optional(),
  }),
  // A visitor's bet from a town-funded guest wallet on the market's Uniswap pool.
  event("visitor_traded", {
    visitor: z.string().min(1).max(24),
    address: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
    marketId: MarketId,
    side: Side,
    amount: z.number().positive(),
    priceAfter: Probability,
    txRef: z.string().min(1),
  }),
]);
export type WorldEvent = z.infer<typeof WorldEvent>;
export type WorldEventType = WorldEvent["type"];
