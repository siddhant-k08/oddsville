import { getContractAddress, keccak256, pad, toHex, type Address, type Hex } from "viem";

/** Price ticks are powers of 1.0001; v4 keeps them within these bounds. */
const MIN_TICK = -887272;
const MAX_TICK = 887272;
const Q96 = 2n ** 96n;

export const TICK_SPACING = 60;
export const FEE = 3000;
/** The YES price never leaves this band: a market is never certain until it resolves. */
export const BAND = [0.02, 0.98] as const;

/** Pools hold two tokens in address order. */
export function sortPair(a: Address, b: Address): [Address, Address] {
  return BigInt(a) < BigInt(b) ? [a, b] : [b, a];
}

/** The pool's price of token1 in token0 when YES (worth p dollars) and the dollar have equal decimals. */
export const poolPrice = (yes: number, yesIsToken0: boolean) => (yesIsToken0 ? yes : 1 / yes);

export function sqrtPriceX96(price: number): bigint {
  // 2^96 is split so the float keeps its precision: sqrt(price) * 2^48 first, then * 2^48.
  return BigInt(Math.round(Math.sqrt(price) * 2 ** 48)) * 2n ** 48n;
}

/** The YES probability a pool's sqrt price stands for. */
export function yesFromSqrtPrice(sqrtX96: bigint, yesIsToken0: boolean): number {
  const root = Number((sqrtX96 * 10n ** 18n) / Q96) / 1e18;
  const price = root * root;
  return yesIsToken0 ? price : 1 / price;
}

/** The tick for a price, rounded down to the pool's spacing. */
export function tickFor(price: number, spacing = TICK_SPACING): number {
  const tick = Math.floor(Math.log(price) / Math.log(1.0001));
  const aligned = Math.floor(tick / spacing) * spacing;
  return Math.max(Math.ceil(MIN_TICK / spacing) * spacing, Math.min(Math.floor(MAX_TICK / spacing) * spacing, aligned));
}

/** The ticks that hold liquidity: the YES band, in the pool's own price terms. */
export function bandTicks(yesIsToken0: boolean): { lower: number; upper: number } {
  const ends = BAND.map((p) => tickFor(poolPrice(p, yesIsToken0)));
  return { lower: Math.min(...ends), upper: Math.max(...ends) };
}

/** Swap limits at the band's edges, so a trade can never push the price past it. */
export function bandLimits(yesIsToken0: boolean): { low: bigint; high: bigint } {
  const [a, b] = [sqrtPriceX96(poolPrice(BAND[0], yesIsToken0)), sqrtPriceX96(poolPrice(BAND[1], yesIsToken0))];
  return { low: a < b ? a : b, high: a < b ? b : a };
}

/** v4 hook permissions live in the lowest 14 bits of the hook's address. */
export const HOOK_FLAGS = { beforeInitialize: 1n << 13n, beforeSwap: 1n << 7n } as const;
const ALL_FLAGS = (1n << 14n) - 1n;

/** Finds a CREATE2 salt that puts exactly the wanted flags in the hook's address. */
export function mineSalt(deployer: Address, initCode: Hex, flags: bigint, start = 0n): { salt: Hex; address: Address } {
  const bytecodeHash = keccak256(initCode);
  for (let i = start; i < start + 2_000_000n; i++) {
    const salt = pad(toHex(i), { size: 32 });
    const address = getContractAddress({ from: deployer, opcode: "CREATE2", salt, bytecodeHash });
    if ((BigInt(address) & ALL_FLAGS) === flags) return { salt, address };
  }
  throw new Error("no salt found");
}

/**
 * Where a bet leaves the YES price, before it is made: the pool's liquidity is one band, so the price moves as
 * x*y=k within it. `amount` is dollars for YES, or YES shares sold for NO; the 0.3% fee comes off the input.
 */
export function quoteYes(yes: number, side: "yes" | "no", amount: number, liquidity: number, yesIsToken0: boolean): number {
  const input = amount * (1 - FEE / 1_000_000);
  const root = Math.sqrt(poolPrice(yes, yesIsToken0));
  // Paying token1 raises the pool price; paying token0 lowers it.
  const payingToken1 = (side === "yes") === yesIsToken0;
  const after = payingToken1 ? root + input / liquidity : 1 / (1 / root + input / liquidity);
  const price = after * after;
  const result = yesIsToken0 ? price : 1 / price;
  return Math.min(BAND[1], Math.max(BAND[0], result));
}
