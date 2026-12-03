import { describe, expect, it } from "vitest";
import { maxPrice, QUIET_BELOW_TINYBARS, quote } from "./pricing";

const base = 100000n; // 0.10 USDC
const rich = { tinybars: 500_000_000n, funds: 20_000_000n };

describe("quote", () => {
  it.each([
    ["short of money", 0n, "150000"],
    ["still thin", 499_999n, "150000"],
    ["comfortable", 500_000n, "120000"],
    ["well off", 5_000_000n, "110000"],
  ])("when %s charges accordingly", (_name, funds, amount) => {
    expect(quote({ ...rich, funds }, base)).toEqual({ quiet: false, amount });
  });

  it("goes quiet when it cannot pay for its receipts", () => {
    expect(quote({ ...rich, tinybars: QUIET_BELOW_TINYBARS - 1n }, base).quiet).toBe(true);
  });

  it("never asks more than its stated ceiling", () => {
    expect(maxPrice(base)).toBe(150000n);
  });
});
