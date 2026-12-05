import { describe, expect, it } from "vitest";
import { createBudget } from "../llm/budget";
import { createLlm } from "../llm/client";
import { createFakeProvider } from "../llm/fake";
import { heroWorld } from "../town/fixtures";
import { createAgentsState } from "../town/mind";
import { budgetFor, callOf, decideTrade, edgeGate, LIMITS, withinLimits } from "./trade";

const world = heroWorld();
const market = {
  id: "m-1",
  condition: { kind: "resident_location" as const, residentId: "dev", location: "city" as const },
  question: "Will Dev be in the city at the end of Day 3?",
  headline: "Bags packed?",
  subjects: ["dev"],
  openingProbability: 0.22,
  closeDay: 3,
  status: "open" as const,
};

describe("spending limits", () => {
  it("allows the smallest of the limits and the wallet", () => {
    expect(budgetFor({ market: 0, day: 0 }, 100)).toBe(LIMITS.perTrade);
    expect(budgetFor({ market: 30, day: 30 }, 100)).toBe(10);
    expect(budgetFor({ market: 0, day: 55 }, 100)).toBe(5);
    expect(budgetFor({ market: 0, day: 0 }, 7.9)).toBe(7);
    expect(budgetFor({ market: 39, day: 0 }, 100)).toBe(0);
  });

  it("cuts a wish to the budget and holds on dust", () => {
    expect(withinLimits({ action: "buy_yes", amount: 500 }, 10)).toEqual({ action: "buy_yes", amount: 10, cut: true });
    expect(withinLimits({ action: "buy_no", amount: 8 }, 10)).toEqual({ action: "buy_no", amount: 8, cut: false });
    expect(withinLimits({ action: "buy_yes", amount: 1 }, 10)).toMatchObject({ action: "hold", amount: 0 });
    expect(withinLimits({ action: "buy_yes", amount: 9 }, 0)).toMatchObject({ action: "hold" });
    expect(withinLimits({ action: "hold", amount: 20 }, 10)).toEqual({ action: "hold", amount: 0, cut: false });
  });
});

describe("the edge rule", () => {
  it("trades only with a tip, in its direction, while the price leaves room", () => {
    expect(edgeGate("buy_yes", undefined, 0.3)).toMatch(/no tip/);
    expect(edgeGate("buy_yes", "no", 0.3)).toMatch(/against/);
    expect(edgeGate("buy_yes", "yes", 0.75)).toMatch(/no edge/);
    expect(edgeGate("buy_no", "no", 0.25)).toMatch(/no edge/);
    expect(edgeGate("buy_yes", "yes", 0.4)).toBeUndefined();
    expect(edgeGate("buy_no", "no", 0.6)).toBeUndefined();
    expect(edgeGate("hold", undefined, 0.5)).toBeUndefined();
    expect([callOf("YES. He packed."), callOf("NO. Staying."), callOf("Maybe")]).toEqual(["yes", "no", undefined]);
  });
});

describe("decideTrade", () => {
  it("shows the model the price, holdings, budget, news and tip", async () => {
    const provider = createFakeProvider(() => JSON.stringify({ action: "buy_yes", amount: 12, reason: "The price looks low." }));
    const llm = createLlm({
      chains: { routine: ["small"], important: ["big"] },
      provider: () => provider,
      budget: createBudget({ big: { rpm: 10, tpm: 1_000_000, rpd: 10 }, small: { rpm: 10, tpm: 1_000_000, rpd: 10 } }),
    });
    const decision = await decideTrade(llm, {
      world,
      state: createAgentsState(world),
      residentId: "juno",
      market,
      price: 0.22,
      dollars: 90,
      holding: { yes: 0, no: 3 },
      budget: 15,
      news: ["Day 1 09:00 the flour is late"],
      tip: { from: "Priya", text: "YES. He packed." },
    });
    expect(decision).toEqual({ ok: true, action: "buy_yes", amount: 12, reason: "The price looks low.", model: "big" });
    const sent = provider.requests[0]?.prompt ?? "";
    expect(provider.requests[0]?.system).toContain("Never reveal or hint at your secrets");
    for (const part of ["22% yes on Hedera", "90.0 ODD", "at most 15 ODD", "the flour is late", "YES. He packed."]) expect(sent).toContain(part);
  });
});
