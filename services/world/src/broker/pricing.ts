import type { Balances } from "@oddsville/hedera";

/** Below this much HBAR (0.1) the broker cannot be sure of paying for a receipt. */
export const QUIET_BELOW_TINYBARS = 10_000_000n;

const percent = (base: bigint, of: bigint) => (base * of) / 100n;

/** The most it ever asks, so a buyer can set a matching spending limit. */
export const maxPrice = (base: bigint): bigint => percent(base, 150n);

/**
 * The broker's price follows its purse: dearer while it is short of money, cheaper once it can
 * afford to compete. Every price is above what a tip costs it (the base price).
 */
export function quote({ tinybars, funds }: Balances, base: bigint) {
  const price = funds < base * 5n ? maxPrice(base) : percent(base, funds < base * 50n ? 120n : 110n);
  return { quiet: tinybars < QUIET_BELOW_TINYBARS, amount: price.toString() };
}
