import type { Movement } from "@oddsville/db";
import { decodePaymentResponseHeader } from "@x402/core/http";
import { z } from "zod";

/** Another team's agent that sells something over x402 on Hedera testnet. Listed by us after they agree. */
export const Partner = z.object({
  name: z.string().min(1).max(40),
  url: z.url(),
  method: z.enum(["GET", "POST"]).default("GET"),
  /** Sent as JSON on a POST. */
  body: z.unknown().optional(),
});
export type Partner = z.infer<typeof Partner>;

/** The partners from EXTERNAL_AGENTS (a JSON list); anything unreadable means none. */
export function partnersFrom(raw: string | undefined): Partner[] {
  try {
    return z.array(Partner).parse(JSON.parse(raw ?? "[]"));
  } catch {
    return [];
  }
}

type Options = {
  partners: Partner[];
  /** Pays for one request from the broker's account, within the spend limits. */
  pay: (partner: Partner) => Promise<{ response: Response; amount: string; asset: string }>;
  book: (movement: Omit<Movement, "agent">) => Promise<void>;
  remember: (note: string) => Promise<void>;
  log: (message: string) => void;
  /** At most one purchase this often, in turn through the list. */
  everyMs: number;
  now?: () => number;
};

const MAX_NOTE = 300;

/**
 * The broker buys from other teams' agents: data for itself, revenue for them. Each purchase is a cost on the
 * broker's public ledger with the partner's name, and what it learned goes into its memory.
 */
export function createPartnerBuyer({ partners, pay, book, remember, log, everyMs, now = Date.now }: Options) {
  let next = 0;
  let last = Number.NEGATIVE_INFINITY;
  return {
    async run() {
      if (partners.length === 0 || now() - last < everyMs) return;
      const partner = partners[next % partners.length] as Partner;
      next += 1;
      last = now();
      const { response, amount, asset } = await pay(partner);
      const header = response.headers.get("payment-response");
      if (!response.ok || !header) {
        log(`partners: ${partner.name} answered ${response.status}, nothing paid`);
        return;
      }
      const settled = decodePaymentResponseHeader(header);
      await book({ kind: "cost", item: "data_purchase", asset, amount, counterparty: partner.name, ref: settled.transaction, counted: false });
      const text = (await response.text()).replace(/\s+/g, " ").slice(0, MAX_NOTE);
      await remember(`You bought information from ${partner.name}, another team's agent: ${JSON.stringify(text)}`);
      log(`partners: bought from ${partner.name}: ${settled.transaction}`);
    },
  };
}
