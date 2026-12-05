/** Messages between the world service and the web app. Anything not listed here stays private. */
import { z } from "zod";
import { AnswerText } from "./action";
import { Sha256Hex, WorldEvent } from "./event";
import { Day, MarketId, QuestionId, ResidentId, Side } from "./ids";
import { Market, Probability } from "./market";
import { LocationId } from "./world";

export const PublicResident = z.object({
  id: ResidentId,
  name: z.string(),
  job: z.string(),
  location: LocationId,
  money: z.number(),
  /** A newcomer's Kenney character; founding residents have their own. */
  look: z.string().optional(),
  /** Who brought a newcomer to town. */
  by: z.string().optional(),
  /** Where their visitor has sent them, while that lasts. */
  sentTo: LocationId.optional(),
});
export type PublicResident = z.infer<typeof PublicResident>;

export const PublicBusiness = z.object({ location: LocationId, ownerId: ResidentId, open: z.boolean() });

export const TownView = z.object({
  clock: z.object({ tick: z.number().int().min(0), day: Day, minute: z.number().int().min(0).max(1439) }),
  tickMs: z.number().positive(),
  residents: z.array(PublicResident),
  businesses: z.array(PublicBusiness),
  /** Pairs who are partners now: the only relationships that can still change. */
  partners: z.array(z.tuple([ResidentId, ResidentId])).optional(),
  markets: z.array(Market),
  /** Newcomers who left town; their wallets stay on the leaderboard. */
  departed: z.array(z.object({ id: ResidentId, name: z.string() })).optional(),
  /** YES price on each market's Uniswap pool, once it trades there. */
  prices: z.record(z.string(), Probability).optional(),
  /** Each market's pool: its YES token and v4 pool id, for links to the explorer. */
  pools: z.record(z.string(), z.object({ yes: z.string(), poolId: z.string() })).optional(),
});
export type TownView = z.infer<typeof TownView>;

/** One confirmed HCS message and the events it carried. */
export const LogEntry = z.object({ consensusTimestamp: z.string(), url: z.url(), events: z.array(WorldEvent) });
export type LogEntry = z.infer<typeof LogEntry>;

/** What the town offers visitors, so the page knows which buttons to show and what they cost. */
export const About = z.object({
  /** The base price of a question, in the asset's smallest units. */
  ask: z
    .object({ asset: z.string(), amount: z.string(), symbol: z.string(), decimals: z.number().int().min(0), demo: z.boolean() })
    .nullable(),
  /** The resident who sells information at a price of their own (see /broker). */
  broker: ResidentId.nullable(),
  ens: z.object({ parent: z.string() }).nullable(),
  /** Each founding resident's own Hedera account, which their paid answers pay into. */
  accounts: z.record(z.string(), z.string()).optional(),
});
export type About = z.infer<typeof About>;

export const Snapshot = TownView.extend({ log: z.array(LogEntry), about: About.optional() });
export type Snapshot = z.infer<typeof Snapshot>;

export const ServerMessage = z.discriminatedUnion("type", [
  z.object({ type: z.literal("snapshot"), snapshot: Snapshot }),
  z.object({ type: z.literal("tick"), view: TownView, events: z.array(WorldEvent) }),
  z.object({ type: z.literal("log"), entries: z.array(LogEntry) }),
]);
export type ServerMessage = z.infer<typeof ServerMessage>;

export const QuestionText = z.string().trim().min(1).max(280);
export const AskRequest = z.object({ question: QuestionText });
export type AskRequest = z.infer<typeof AskRequest>;

/** The answer a payer gets. Whether it is true stays secret until the salt is revealed. */
export const AskReply = z.object({
  questionId: QuestionId,
  residentId: ResidentId,
  answer: AnswerText,
  commitment: Sha256Hex,
  receipt: z.object({ topicId: z.string(), sequenceNumber: z.number().int(), consensusTimestamp: z.string(), url: z.url() }),
});
export type AskReply = z.infer<typeof AskReply>;

export const DemoAskRequest = AskRequest.extend({ residentId: ResidentId });
export const DemoAskReply = AskReply.extend({ payment: z.object({ transaction: z.string(), url: z.url() }) });
export type DemoAskReply = z.infer<typeof DemoAskReply>;

/**
 * A tip: the resident's YES or NO call on one open market, with a reason. Sealed on Hedera before it is returned;
 * if the call turns out wrong (or the market is called off) the price comes back to the payer.
 */
export const TipReply = AskReply.extend({ marketId: MarketId, call: Side, reason: z.string() });
export type TipReply = z.infer<typeof TipReply>;
export const DemoTipRequest = z.object({ residentId: ResidentId, marketId: MarketId });
export const DemoTipReply = TipReply.extend({ payment: z.object({ transaction: z.string(), url: z.url() }) });
export type DemoTipReply = z.infer<typeof DemoTipReply>;

/** One movement in an agent's books, as published and as served. Amounts are in smallest units. */
export const LedgerEntry = z.object({
  kind: z.enum(["revenue", "cost"]),
  item: z.enum(["answer_sale", "receipt_fee", "tip", "trade_gas", "refund_in", "refund_out", "data_purchase"]),
  asset: z.string(),
  amount: z.string(),
  counterparty: z.string(),
  ref: z.string(),
  /** True only for money from someone who is not us. */
  counted: z.boolean(),
});
export type LedgerEntry = z.infer<typeof LedgerEntry>;

export const BrokerView = z.object({
  resident: ResidentId,
  account: z.string(),
  accountUrl: z.url(),
  quiet: z.boolean(),
  price: z.object({ asset: z.string(), amount: z.string() }),
  balances: z.object({ tinybars: z.string(), funds: z.string() }).nullable(),
  totals: z.object({ revenue: z.string(), outsideRevenue: z.string(), tips: z.string(), receiptFeesTinybars: z.string() }),
  entries: z.array(LedgerEntry.extend({ at: z.string(), url: z.url() })),
});
export type BrokerView = z.infer<typeof BrokerView>;
