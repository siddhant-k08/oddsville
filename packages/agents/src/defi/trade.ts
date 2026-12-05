import { findResident, type World } from "@oddsville/engine";
import type { Market } from "@oddsville/shared";
import { z } from "zod";
import type { Llm, LlmFailure } from "../llm/client";
import { toModelSchema } from "../llm/schema";
import { plainText } from "../text";
import type { AgentsState } from "../town/mind";
import { describeResident } from "../town/prompt";

export const TradeAction = z.enum(["buy_yes", "buy_no", "hold"]);
export type TradeAction = z.infer<typeof TradeAction>;

/** The most the agent may risk, in ODD. Code enforces these whatever the model says. */
export const LIMITS = { perTrade: 20, perMarket: 40, perDay: 60, smallest: 2 } as const;

const MAX_REASON = 160;

const SYSTEM = `You are the information broker of Oddsville and you trade your own money on the town's prediction market on Hedera.
Decide on one market: "buy_yes", "buy_no" or "hold", an amount in ODD, and one public reason.
Weigh the market price against what you know. A bought tip may be wrong or a deliberate lie; its seller refunds you if it misses, but your trade is not refunded.
Hold when you have no edge. Stay within the limits you are given. Code enforces one more rule: you may only buy the side your bought tip calls, and only while YES is under 70% (for a YES call) or above 30% (for a NO call); anything else is held.
The reason is published on Hedera for everyone to read: at most 140 characters, in your own words, without long dashes. It may speak only of the market price and the public news. Never reveal or hint at your secrets, anything only you saw or were told, or the tip you bought: that knowledge is what you sell.
Reply as {"action":ACTION,"amount":NUMBER,"reason":TEXT}.`;

export type TradeRequest = {
  world: World;
  state: AgentsState;
  residentId: string;
  market: Market;
  /** YES price on the Hedera pool. */
  price: number;
  dollars: number;
  holding: { yes: number; no: number };
  /** The most this decision may spend, after the limits. */
  budget: number;
  news: string[];
  tip?: { from: string; text: string } | undefined;
};

export type TradeDecision = { ok: true; action: TradeAction; amount: number; reason: string; model: string } | { ok: false; reason: LlmFailure };

function prompt({ world, state, residentId, market, price, dollars, holding, budget, news, tip }: TradeRequest): string {
  const resident = findResident(world, residentId);
  if (!resident) throw new Error(`no resident ${residentId}`);
  return [
    describeResident(world, state, resident),
    `The market: ${market.question} It trades at ${Math.round(price * 100)}% yes on Hedera and closes at the end of Day ${market.closeDay}.`,
    `You hold ${dollars.toFixed(1)} ODD, ${holding.yes.toFixed(1)} YES and ${holding.no.toFixed(1)} NO shares here.`,
    `Limit for this decision: at most ${budget} ODD.`,
    ["Public news:", ...(news.length > 0 ? news : ["Nothing yet."])].join("\n"),
    tip ? `You bought this tip from ${tip.from}: ${JSON.stringify(tip.text)}` : "You bought no tip this time.",
  ].join("\n\n");
}

/** The model proposes; `withinLimits` decides what may actually be spent. */
export async function decideTrade(llm: Llm, input: TradeRequest): Promise<TradeDecision> {
  const shape = z.object({ action: TradeAction, amount: z.number(), reason: z.string() });
  const result = await llm.generate({
    tier: "important",
    system: SYSTEM,
    prompt: prompt(input),
    jsonSchema: toModelSchema(shape),
    parse: shape,
  });
  if (!result.ok) return { ok: false, reason: result.reason };
  const { action, amount } = result.data;
  const reason = plainText(result.data.reason).slice(0, MAX_REASON).trim() || "No reason given.";
  return { ok: true, action, amount, reason, model: result.model };
}

/** How far the price must sit from a tip's call before the agent may act on it: 15 points of room to be right. */
export const EDGE = 0.15;

/**
 * Code's rule over the model: trade only in the direction of a bought tip, and only while the price still leaves
 * an edge (YES below 70%, NO above 30%). No tip, no trade. Returns why it holds, or nothing if the trade may go.
 */
export function edgeGate(action: TradeAction, call: "yes" | "no" | undefined, price: number): string | undefined {
  if (action === "hold") return undefined;
  if (!call) return "no tip to trade on";
  const side = action === "buy_yes" ? "yes" : "no";
  if (side !== call) return "against the tip it bought";
  if (side === "yes" ? price > 1 - EDGE - 0.15 : price < EDGE + 0.15) return "no edge left at this price";
  return undefined;
}

/** The call a tip makes, from its sealed text ("YES. ..." or "NO. ..."). */
export const callOf = (text: string): "yes" | "no" | undefined => (/^YES\b/.test(text) ? "yes" : /^NO\b/.test(text) ? "no" : undefined);

/** What this decision may spend, given what has been spent on this market and today, and what the wallet holds. */
export function budgetFor(spent: { market: number; day: number }, dollars: number): number {
  const room = Math.min(LIMITS.perTrade, LIMITS.perMarket - spent.market, LIMITS.perDay - spent.day, Math.floor(dollars));
  return room >= LIMITS.smallest ? room : 0;
}

/** The model's wish, cut to the budget. Anything under the smallest trade becomes a hold. */
export function withinLimits(wish: { action: TradeAction; amount: number }, budget: number): { action: TradeAction; amount: number; cut: boolean } {
  if (wish.action === "hold" || !Number.isFinite(wish.amount)) return { action: "hold", amount: 0, cut: false };
  const amount = Math.floor(Math.min(wish.amount, budget));
  if (amount < LIMITS.smallest) return { action: "hold", amount: 0, cut: wish.amount > 0 };
  return { action: wish.action, amount, cut: amount < wish.amount };
}
