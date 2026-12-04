import type { Market } from "@oddsville/shared";
import { describe, expect, it } from "vitest";
import { MAX_TRADE, plan, tradeSize, type Pools } from "./plan";

const market = (id: string, status: Market["status"]): Market => ({
  id,
  status,
  question: "Will Mara's bakery open by Day 3?",
  headline: "Bakery watch",
  subjects: ["mara"],
  closeDay: 3,
  openingProbability: 0.7,
  condition: { kind: "business_open", residentId: "mara", day: 3 },
  ...(status === "resolved" ? { outcome: "yes" as const } : {}),
});
const cancelled = (id: string): Market => ({ ...market(id, "closed"), cancelled: true });

const a = "0x00000000000000000000000000000000000000aa";
const b = "0x00000000000000000000000000000000000000bb";
const full = (marketId: string, extra: Partial<Pools[string]> = {}): Pools[string] => ({
  marketId,
  yes: a,
  yesIsToken0: true,
  key: { currency0: a, currency1: b, fee: 3000, tickSpacing: 60, hooks: b },
  poolId: `0x${"1".repeat(64)}`,
  initialized: true,
  liquidity: true,
  funded: ["mara"],
  paidOut: false,
  ...extra,
});

describe("plan", () => {
  it("opens pools for open markets, and finishes half-made ones", () => {
    const pools: Pools = { "m-2": full("m-2", { liquidity: false }), "m-3": full("m-3") };
    const { open } = plan([market("m-1", "open"), market("m-2", "open"), market("m-3", "open")], pools);
    expect(open.map((m) => m.id)).toEqual(["m-1", "m-2"]);
  });

  it("funds a newcomer in every pool that is already trading", () => {
    const pools: Pools = { "m-1": full("m-1") };
    expect(plan([market("m-1", "open")], pools, ["mara"]).open).toEqual([]);
    expect(plan([market("m-1", "open")], pools, ["mara", "ada"]).open.map((m) => m.id)).toEqual(["m-1"]);
  });

  it("closes the pools of markets that stopped trading, once", () => {
    const pools: Pools = { "m-1": full("m-1"), "m-2": full("m-2", { closedTx: `0x${"2".repeat(64)}` }) };
    const { close } = plan([market("m-1", "closed"), market("m-2", "resolved"), market("m-3", "closed")], pools);
    expect(close.map((m) => m.id)).toEqual(["m-1"]);
  });
});

describe("settling", () => {
  const no = "0x00000000000000000000000000000000000000cc";
  const hash = (d: string) => `0x${d.repeat(64)}` as const;

  it("settles resolved and called-off markets once, only where the book holds their shares", () => {
    const pools: Pools = {
      "m-1": full("m-1", { no }),
      "m-2": full("m-2", { no }),
      "m-3": full("m-3", { no, settledTx: hash("3") }),
      "m-4": full("m-4"),
      "m-5": full("m-5", { no }),
    };
    const markets = [market("m-1", "resolved"), cancelled("m-2"), market("m-3", "resolved"), market("m-4", "resolved"), market("m-5", "closed")];
    expect(plan(markets, pools).settle.map((m) => m.id)).toEqual(["m-1", "m-2"]);
  });

  it("pays out a settled market once", () => {
    const pools: Pools = {
      "m-1": full("m-1", { no, settledTx: hash("1") }),
      "m-2": full("m-2", { no, settledTx: hash("2"), paidOut: true }),
    };
    expect(plan([market("m-1", "resolved"), market("m-2", "resolved")], pools).payOut.map((m) => m.id)).toEqual(["m-1"]);
  });
});

describe("tradeSize", () => {
  const units = (n: number) => BigInt(n) * 10n ** 18n;

  it("spends what was asked, capped, and never more than the wallet holds", () => {
    expect(tradeSize(5, units(100))).toBe(units(5));
    expect(tradeSize(500, units(100))).toBe(units(MAX_TRADE));
    expect(tradeSize(15, units(3))).toBe(units(3));
    expect(tradeSize(2.5, units(100))).toBe(25n * 10n ** 17n);
  });
});
