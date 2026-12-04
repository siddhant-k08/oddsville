import { describe, expect, it } from "vitest";
import { createBudget } from "../llm/budget";
import { createLlm } from "../llm/client";
import { createFakeProvider } from "../llm/fake";
import { heroWorld } from "../town/fixtures";
import { createAgentsState } from "../town/mind";
import { sellTip, tipText } from "./tip";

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
const request = { world, state: createAgentsState(world), residentId: "priya", market, price: "0.10 USDC", odds: 0.25, holding: { yes: 0, no: 12 } };

function llmSaying(reply: unknown) {
  const provider = createFakeProvider(() => JSON.stringify(reply));
  const llm = createLlm({
    chains: { routine: ["small"], important: ["big"] },
    provider: () => provider,
    budget: createBudget({ big: { rpm: 100, tpm: 1_000_000, rpd: 100 }, small: { rpm: 100, tpm: 1_000_000, rpd: 100 } }),
  });
  return { llm, provider };
}

describe("sellTip", () => {
  it("gives the model the resident's secrets, the market, its price and their shares", async () => {
    const { llm, provider } = llmSaying({ mode: "truth", call: "yes", reason: "My brother has a bag packed." });
    expect(await sellTip(llm, request)).toEqual({ ok: true, mode: "truth", call: "yes", reason: "My brother has a bag packed.", model: "big" });
    const prompt = provider.requests[0]?.prompt ?? "";
    expect(prompt).toContain("job offer in the city");
    expect(prompt).toContain("Will Dev be in the city at the end of Day 3? It trades at 25% yes");
    expect(prompt).toContain("You hold 0 YES and 12 NO shares");
    expect(provider.requests[0]?.model).toBe("big");
  });

  it("allows a knowing lie but not a refusal, since a tip was paid for", async () => {
    expect(await sellTip(llmSaying({ mode: "lie", call: "no", reason: "He is staying." }).llm, request)).toMatchObject({ ok: true, mode: "lie", call: "no" });
    expect(await sellTip(llmSaying({ mode: "refuse", call: "no", reason: "x" }).llm, request)).toMatchObject({ ok: false });
  });

  it("writes the call first", () => {
    expect(tipText("yes", "He packed.")).toBe("YES. He packed.");
  });
});
