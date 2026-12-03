import { heroScenario, scriptedAnswer } from "@oddsville/engine";
import { describe, expect, it } from "vitest";
import { createBudget } from "../llm/budget";
import { createLlm } from "../llm/client";
import { createFakeProvider } from "../llm/fake";
import { heroWorld } from "../town/fixtures";
import { createAgentsState } from "../town/mind";
import { answerQuestion } from "./answer";

const world = heroWorld();
const state = createAgentsState(world);
const script = scriptedAnswer(heroScenario().scenario, "dev", 0);
const ask = { world, state, residentId: "dev", question: "Are you staying at the bakery?", price: "0.10 USDC" };

function llmSaying(...replies: string[]) {
  let next = 0;
  const provider = createFakeProvider(() => replies[Math.min(next++, replies.length - 1)] ?? "");
  const llm = createLlm({
    chains: { routine: ["small"], important: ["big"] },
    provider: () => provider,
    budget: createBudget({ big: { rpm: 100, tpm: 1_000_000, rpd: 100 }, small: { rpm: 100, tpm: 1_000_000, rpd: 100 } }),
  });
  return { llm, provider };
}
const reply = (mode: string, text: string) => JSON.stringify({ mode, text });

describe("answerQuestion", () => {
  it("asks the important tier with the resident's secrets and the question", async () => {
    const { llm, provider } = llmSaying(reply("truth", "I have an offer in the city."));
    expect(await answerQuestion(llm, ask)).toEqual({ ok: true, mode: "truth", text: "I have an offer in the city.", model: "big" });
    const [request] = provider.requests;
    expect(request?.prompt).toContain("Has a job offer in the city");
    expect(request?.prompt).toContain(JSON.stringify(ask.question));
    expect(request?.prompt).toContain("0.10 USDC");
  });

  it("shows the odds about the resident", async () => {
    const market = {
      id: "m-1",
      condition: { kind: "resident_location" as const, residentId: "dev", location: "city" as const },
      question: "Will Dev be in the city?",
      headline: "Bags packed?",
      subjects: ["dev"],
      openingProbability: 0.4,
      closeDay: 2,
      status: "open" as const,
    };
    const { llm, provider } = llmSaying(reply("refuse", "No comment."));
    await answerQuestion(llm, { ...ask, world: { ...world, markets: [market] } });
    expect(provider.requests[0]?.prompt).toContain("40% yes");
  });

  it("forces a scripted lie and tells the model what to protect", async () => {
    const { llm, provider } = llmSaying(reply("lie", "I am not going anywhere."));
    expect(await answerQuestion(llm, { ...ask, script })).toMatchObject({ ok: true, mode: "lie" });
    expect(provider.requests[0]?.prompt).toContain("you must lie");
    expect(JSON.stringify(provider.requests[0]?.jsonSchema)).toContain('"enum":["lie"]');
  });

  it("tries a scripted lie once more rather than mislabel an answer", async () => {
    const { llm, provider } = llmSaying(reply("truth", "I am leaving."), reply("lie", "I am staying."));
    expect(await answerQuestion(llm, { ...ask, script })).toMatchObject({ ok: true, text: "I am staying." });
    expect(provider.requests).toHaveLength(2);
  });

  it("fails when the model will not follow the script", async () => {
    const { llm } = llmSaying(reply("truth", "I am leaving."));
    expect(await answerQuestion(llm, { ...ask, script })).toEqual({ ok: false, reason: "malformed" });
  });

  it("never ends an answer in a space, which would break its hash once read back", async () => {
    const { llm } = llmSaying(reply("truth", `${"a".repeat(499)} tail`));
    const answer = await answerQuestion(llm, ask);
    expect(answer.ok && answer.text).toBe("a".repeat(499));
  });

  it("cleans and shortens what comes back", async () => {
    const dash = String.fromCharCode(0x2014);
    const { llm } = llmSaying(reply("truth", `Well ${dash} ${"a".repeat(600)}`));
    const answer = await answerQuestion(llm, ask);
    expect(answer.ok && answer.text.startsWith("Well, a")).toBe(true);
    expect(answer.ok && answer.text.length).toBe(500);
  });
});
