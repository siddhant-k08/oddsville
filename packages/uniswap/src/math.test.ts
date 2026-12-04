import { encodeAbiParameters, keccak256 } from "viem";
import { describe, expect, it } from "vitest";
import { bandLimits, bandTicks, HOOK_FLAGS, mineSalt, poolPrice, quoteYes, sortPair, sqrtPriceX96, tickFor, yesFromSqrtPrice } from "./math";

describe("prices", () => {
  it("round-trips a probability through the pool's sqrt price, either way round", () => {
    for (const yesIsToken0 of [true, false]) {
      for (const p of [0.05, 0.35, 0.7, 0.95]) {
        expect(yesFromSqrtPrice(sqrtPriceX96(poolPrice(p, yesIsToken0)), yesIsToken0)).toBeCloseTo(p, 6);
      }
    }
  });

  it("knows 1:1 is 2^96", () => {
    expect(sqrtPriceX96(1)).toBe(2n ** 96n);
  });

  it("puts ticks on the spacing and keeps the band's order", () => {
    expect(tickFor(1)).toBe(0);
    expect(Math.abs(tickFor(0.5) % 60)).toBe(0);
    for (const yesIsToken0 of [true, false]) {
      const { lower, upper } = bandTicks(yesIsToken0);
      expect(lower).toBeLessThan(upper);
      const { low, high } = bandLimits(yesIsToken0);
      expect(low).toBeLessThan(high);
      // The opening price sits inside the band.
      const open = sqrtPriceX96(poolPrice(0.7, yesIsToken0));
      expect(open > low && open < high).toBe(true);
    }
  });

  it("sorts a pair by address", () => {
    const a = "0x00000000000000000000000000000000000000aa";
    const b = "0x00000000000000000000000000000000000000bb";
    expect(sortPair(b, a)).toEqual([a, b]);
  });
});

describe("mineSalt", () => {
  it("finds an address carrying exactly the hook's flags", () => {
    const initCode = encodeAbiParameters([{ type: "string" }], ["oddsville"]);
    const flags = HOOK_FLAGS.beforeInitialize | HOOK_FLAGS.beforeSwap;
    const { address, salt } = mineSalt("0x4e59b44847b379578588920cA78FbF26c0B4956C", initCode, flags);
    expect(BigInt(address) & ((1n << 14n) - 1n)).toBe(flags);
    expect(salt).toMatch(/^0x[0-9a-f]{64}$/);
    expect(keccak256(initCode)).toMatch(/^0x/);
  });
});

describe("quoteYes", () => {
  it("matches the rehearsal on Sepolia: 10 dollars of YES took 70% to 74.2%, then 20 YES sold took it to 68.2%", () => {
    for (const yesIsToken0 of [true, false]) {
      const up = quoteYes(0.7, "yes", 10, 400, yesIsToken0);
      expect(up).toBeCloseTo(0.742, 2);
      expect(quoteYes(up, "no", 20, 400, yesIsToken0)).toBeCloseTo(0.682, 2);
    }
  });

  it("never leaves the band", () => {
    expect(quoteYes(0.97, "yes", 1e6, 400, true)).toBe(0.98);
    expect(quoteYes(0.03, "no", 1e6, 400, false)).toBe(0.02);
  });
});
