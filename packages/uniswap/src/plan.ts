import type { Market } from "@oddsville/shared";
import { z } from "zod";

const Address = z.string().regex(/^0x[0-9a-fA-F]{40}$/) as unknown as z.ZodType<`0x${string}`>;
const Hash = z.string().regex(/^0x[0-9a-fA-F]{64}$/) as unknown as z.ZodType<`0x${string}`>;

/** One market's pool, saved step by step so a restart picks up where it stopped. */
export const Pool = z.object({
  marketId: z.string(),
  yes: Address,
  /** The market's NO share; present for markets backed by the MarketBook (season 2 on). */
  no: Address.optional(),
  yesIsToken0: z.boolean(),
  key: z.object({ currency0: Address, currency1: Address, fee: z.number(), tickSpacing: z.number(), hooks: Address }).optional(),
  poolId: Hash.optional(),
  initialized: z.boolean().default(false),
  liquidity: z.boolean().default(false),
  /** The Insider Gate: the wallets of the agents this market is about may not trade it. */
  insidersTx: Hash.optional(),
  /** Residents given dollars, gas and leave to trade here. */
  funded: z.array(z.string()).default([]),
  closedTx: Hash.optional(),
  openedTx: Hash.optional(),
  /** The MarketBook settlement, citing the Hedera consensus time of the result. */
  settledTx: Hash.optional(),
  /** Every known holder has been paid out. */
  paidOut: z.boolean().default(false),
});
export type Pool = z.infer<typeof Pool>;
export const Pools = z.record(z.string(), Pool);
export type Pools = z.infer<typeof Pools>;

export const ready = (pool: Pool | undefined): pool is Pool & { key: NonNullable<Pool["key"]>; poolId: `0x${string}` } =>
  Boolean(pool?.key && pool.poolId && pool.initialized && pool.liquidity);

/** A market whose result is final: resolved by code, or called off (void). */
const decided = (m: Market) => m.status === "resolved" || (m.status === "closed" && m.cancelled === true);

/**
 * Which pools to open or finish setting up, which to close because their market stopped trading, which markets
 * to settle in the book, and which settled ones still owe their holders.
 */
export function plan(markets: Market[], pools: Pools, residents: string[] = []) {
  // A pool is done once it trades and every resident, newcomers too, holds shares in it.
  const funded = (id: string) => residents.every((r) => pools[id]?.funded.includes(r)) && (pools[id]?.funded.length ?? 0) > 0;
  const open = markets.filter((m) => m.status === "open" && !(ready(pools[m.id]) && funded(m.id)));
  const close = markets.filter((m) => m.status !== "open" && ready(pools[m.id]) && !pools[m.id]?.closedTx);
  const settle = markets.filter((m) => decided(m) && ready(pools[m.id]) && pools[m.id]?.no && !pools[m.id]?.settledTx);
  const payOut = markets.filter((m) => pools[m.id]?.settledTx && !pools[m.id]?.paidOut);
  return { open, close, settle, payOut };
}

/** Most a resident may put into one trade, in dollars or YES shares. */
export const MAX_TRADE = 20;

/** How much a trade really spends: what was asked, within the cap and what the wallet holds (18 decimals). */
export function tradeSize(asked: number, balance: bigint): bigint {
  const want = BigInt(Math.round(Math.min(asked, MAX_TRADE) * 1e6)) * 10n ** 12n;
  return want < balance ? want : balance;
}
