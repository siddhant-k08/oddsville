import { z } from "zod";
import { MarketId, QuestionId, ResidentId, Side } from "./ids";
import { ItemId, LocationId } from "./world";

export const SpeechText = z.string().trim().min(1).max(280);
export const AnswerText = z.string().trim().min(1).max(500);
export const AnswerMode = z.enum(["truth", "lie", "refuse"]);
export type AnswerMode = z.infer<typeof AnswerMode>;

const Move = z.object({ type: z.literal("move"), to: LocationId });
const Talk = z.object({ type: z.literal("talk"), to: ResidentId, text: SpeechText });
const Work = z.object({ type: z.literal("work") });
const Buy = z.object({ type: z.literal("buy"), item: ItemId });
const Trade = z.object({
  type: z.literal("trade"),
  marketId: MarketId,
  side: Side,
  amount: z.number().positive(),
});
const Idle = z.object({ type: z.literal("idle") });
const AnswerPaidQuestion = z.object({
  type: z.literal("answer_paid_question"),
  questionId: QuestionId,
  mode: AnswerMode,
  text: AnswerText,
});

const townActions = [Move, Talk, Work, Buy, Trade, Idle] as const;

/** What the batched town turn may return. Paid answers use their own call. */
export const TownAction = z.discriminatedUnion("type", townActions);
export type TownAction = z.infer<typeof TownAction>;

export const Action = z.discriminatedUnion("type", [...townActions, AnswerPaidQuestion]);
export type Action = z.infer<typeof Action>;
