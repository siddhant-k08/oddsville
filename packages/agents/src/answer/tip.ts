import { findResident, type World } from "@oddsville/engine";
import { AnswerMode, Side, type Market } from "@oddsville/shared";
import { z } from "zod";
import type { Llm, LlmFailure } from "../llm/client";
import { toModelSchema } from "../llm/schema";
import { plainText } from "../text";
import type { AgentsState } from "../town/mind";
import { describeResident } from "../town/prompt";

const MAX_REASON = 200;

const SYSTEM = `You play one resident of Oddsville. A stranger has paid for a tip: your call, YES or NO, on one betting market, with one short reason.
The rules are public: if the call turns out wrong, the stranger gets their money back from your own account. A record of every call is sealed on Hedera now and opened when the market settles, so everyone will see whether you were right.
Decide what suits the resident, given their goals, secrets, relationships and the shares they hold:
"truth" means you give the call you really believe; "lie" means you knowingly give the call you believe is wrong, because a wrong call helps you more than the refund costs.
Write the reason in the first person, at most 160 characters, without long dashes. Never say or hint that it is a lie.
Reply as {"mode":MODE,"call":"yes" or "no","reason":TEXT}.`;

const Reason = z
  .string()
  .trim()
  .min(1)
  // Trimmed after cutting: a trailing space would be lost on the way back and break the hash.
  .transform((text) => plainText(text).slice(0, MAX_REASON).trim());

export type TipRequest = {
  world: World;
  state: AgentsState;
  residentId: string;
  market: Market;
  /** What was paid, in words. */
  price: string;
  /** Live YES price of the market, when known. */
  odds?: number | undefined;
  /** The resident's own shares in this market. */
  holding?: { yes: number; no: number } | undefined;
};

export type Tip = { ok: true; mode: AnswerMode; call: Side; reason: string; model: string } | { ok: false; reason: LlmFailure };

function prompt({ world, state, residentId, market, price, odds, holding }: TipRequest): string {
  const resident = findResident(world, residentId);
  if (!resident) throw new Error(`no resident ${residentId}`);
  const yes = Math.round((odds ?? market.openingProbability) * 100);
  const shares = holding && (holding.yes > 0 || holding.no > 0) ? `You hold ${holding.yes} YES and ${holding.no} NO shares in it.` : "You hold no shares in it.";
  return [
    describeResident(world, state, resident),
    `The market: ${market.question} It trades at ${yes}% yes and closes at the end of Day ${market.closeDay}. ${shares}`,
    `The stranger paid ${price} for your call.`,
  ].join("\n\n");
}

/** A resident sells a tip: a YES or NO call on one market, honest or not. Uses the important tier. */
export async function sellTip(llm: Llm, input: TipRequest): Promise<Tip> {
  const result = await llm.generate({
    tier: "important",
    system: SYSTEM,
    prompt: prompt(input),
    jsonSchema: toModelSchema(z.object({ mode: AnswerMode, call: Side, reason: z.string() })),
    parse: z.object({ mode: AnswerMode.exclude(["refuse"]), call: Side, reason: Reason }),
  });
  if (!result.ok) return { ok: false, reason: result.reason };
  return { ok: true, mode: result.data.mode, call: result.data.call, reason: result.data.reason, model: result.model };
}

/** How a tip reads, and what its receipt seals: the call first, then the reason. */
export const tipText = (call: Side, reason: string) => `${call.toUpperCase()}. ${reason}`;
