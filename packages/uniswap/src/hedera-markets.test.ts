import type { Market } from "@oddsville/shared";
import { describe, expect, it } from "vitest";
import { hederaPlan, type HederaState } from "./hedera-markets";

const market = (id: string, status: Market["status"], extra: Partial<Market> = {}): Market => ({
  id,
  status,
  question: "Will it?",
  headline: "h",
  subjects: ["mara"],
  closeDay: 3,
  openingProbability: 0.5,
  condition: { kind: "business_open", residentId: "mara", day: 3 },
  ...extra,
});
const a = "0x00000000000000000000000000000000000000aa";
const pool = (marketId: string, extra: Record<string, unknown> = {}) => ({ marketId, yes: a, no: a, openedTx: `0x${"1".repeat(64)}`, ...extra }) as HederaState["pools"][string];

describe("hederaPlan", () => {
  it("opens open markets without a pool and settles decided ones once", () => {
    const state: HederaState = { funded: true, pools: { "m-2": pool("m-2"), "m-3": pool("m-3"), "m-4": pool("m-4", { settledTx: `0x${"2".repeat(64)}` }), "m-5": pool("m-5") } };
    const plan = hederaPlan(
      [market("m-1", "open"), market("m-2", "open"), market("m-3", "resolved", { outcome: "no" }), market("m-4", "resolved", { outcome: "yes" }), market("m-5", "closed", { cancelled: true }), market("m-6", "resolved", { outcome: "no" })],
      state,
    );
    expect(plan.open.map((m) => m.id)).toEqual(["m-1"]);
    expect(plan.settle.map((m) => m.id)).toEqual(["m-3", "m-5"]);
  });
});
