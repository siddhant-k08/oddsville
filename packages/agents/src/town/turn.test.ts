import { describe, expect, it } from "vitest";
import { createBudget } from "../llm/budget";
import { createLlm } from "../llm/client";
import { createFakeProvider } from "../llm/fake";
import { at, heroWorld } from "./fixtures";
import { createAgentsState } from "./mind";
import { townTurn } from "./turn";

const world = at(heroWorld(), 600);
const state = createAgentsState(world);

function llmSaying(reply: unknown) {
  const provider = createFakeProvider(() => JSON.stringify(reply));
  const llm = createLlm({
    chains: { routine: ["fake"], important: ["fake"] },
    provider: () => provider,
    budget: createBudget({ fake: { rpm: 1000, tpm: 10_000_000, rpd: 1000 } }),
  });
  return { llm, provider };
}

describe("townTurn", () => {
  it("makes one call for all thinkers and returns their decisions", async () => {
    const { llm, provider } = llmSaying({
      actions: [
        { residentId: "mara", action: { type: "talk", to: "wren", text: "Come Day 3." } },
        { residentId: "priya", action: { type: "work" } },
      ],
    });
    const turn = await townTurn(llm, world, state, ["mara", "priya"]);
    expect(provider.requests).toHaveLength(1);
    expect(turn).toMatchObject({ ok: true, decisions: { mara: { type: "talk" }, priya: { type: "work" } } });
  });

  it("demands an answer for exactly the residents asked", async () => {
    const { llm, provider } = llmSaying({ actions: [] });
    await townTurn(llm, world, state, ["mara", "priya"]);
    expect(provider.requests[0]?.jsonSchema).toMatchObject({
      properties: { actions: { minItems: 2, maxItems: 2, items: { properties: { residentId: { enum: ["mara", "priya"] } } } } },
    });
    expect(provider.requests[0]?.prompt).toContain("Give one action for each of: mara, priya.");
  });

  it("turns one bad entry into idle without losing the rest", async () => {
    const { llm } = llmSaying({
      actions: [
        { residentId: "mara", action: { type: "fly" } },
        { residentId: "priya", action: { type: "work" } },
      ],
    });
    const turn = await townTurn(llm, world, state, ["mara", "priya"]);
    expect(turn.decisions).toEqual({ mara: { type: "idle" }, priya: { type: "work" } });
  });

  it("ignores residents it did not ask about and second answers", async () => {
    const { llm } = llmSaying({
      actions: [
        { residentId: "dev", action: { type: "work" } },
        { residentId: "mara", action: { type: "work" } },
        { residentId: "mara", action: { type: "idle" } },
      ],
    });
    const turn = await townTurn(llm, world, state, ["mara"]);
    expect(turn.decisions).toEqual({ mara: { type: "work" } });
  });

  it("removes em dashes from speech", async () => {
    const text = `Wait ${String.fromCharCode(0x2014)} listen.`;
    const { llm } = llmSaying({ actions: [{ residentId: "mara", action: { type: "talk", to: "wren", text } }] });
    const turn = await townTurn(llm, world, state, ["mara"]);
    expect(turn.decisions.mara).toMatchObject({ text: "Wait, listen." });
  });

  it("leaves everyone to their routine when the model fails", async () => {
    const { llm } = llmSaying("nonsense");
    expect(await townTurn(llm, world, state, ["mara"])).toEqual({ ok: false, reason: "malformed", decisions: {} });
  });
});
