import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createBudget } from "./budget";
import { createLlm } from "./client";
import { createFakeProvider } from "./fake";
import { ProviderError, type Provider } from "./types";

const Answer = z.object({ word: z.string() });
const request = { tier: "routine" as const, system: "s", prompt: "p", jsonSchema: {}, parse: Answer };
const generous = { rpm: 100, tpm: 1_000_000, rpd: 10 };

function setUp(providers: Record<string, Provider>, rpd = generous.rpd) {
  const models = Object.keys(providers);
  const budget = createBudget(Object.fromEntries(models.map((m) => [m, { ...generous, rpd }])));
  let time = 0;
  const waits: number[] = [];
  const llm = createLlm({
    chains: { routine: models, important: models },
    provider: (model) => {
      const found = providers[model];
      if (!found) throw new Error(`no provider ${model}`);
      return found;
    },
    budget,
    now: () => time,
    sleep: async (ms) => void waits.push(ms),
    timeoutMs: 20,
  });
  return { llm, budget, waits, pass: (ms: number) => (time += ms) };
}

const good = () => createFakeProvider(() => '{"word":"ok"}');
const failing = (kind: "rate_limited" | "unavailable" | "failed") =>
  createFakeProvider(() => {
    throw new ProviderError(kind, kind);
  });

describe("llm", () => {
  it("returns parsed data from the first model", async () => {
    const first = good();
    const { llm } = setUp({ first });
    expect(await llm.generate(request)).toEqual({ ok: true, data: { word: "ok" }, model: "first" });
    expect(first.requests[0]).toMatchObject({ model: "first", system: "s", prompt: "p", temperature: 0.3 });
  });

  it("reads JSON wrapped in a code fence", async () => {
    const { llm } = setUp({ m: createFakeProvider(() => '```json\n{"word":"ok"}\n```') });
    expect(await llm.generate(request)).toMatchObject({ ok: true });
  });

  it.each(["rate_limited", "unavailable"] as const)("falls through and rests a %s model", async (kind) => {
    const first = failing(kind);
    const { llm, pass } = setUp({ first, second: good() });
    expect(await llm.generate(request)).toMatchObject({ ok: true, model: "second" });
    await llm.generate(request);
    expect(first.requests).toHaveLength(1);
    pass(60_001);
    await llm.generate(request);
    expect(first.requests).toHaveLength(2);
  });

  it("retries an unexplained failure once, after a pause, then moves on", async () => {
    const first = failing("failed");
    const { llm, waits } = setUp({ first, second: good() });
    expect(await llm.generate(request)).toMatchObject({ ok: true, model: "second" });
    expect(first.requests).toHaveLength(2);
    expect(waits).toHaveLength(1);
  });

  it("gives up on a slow model without retrying it", async () => {
    const slow = createFakeProvider(() => new Promise<string>(() => {}));
    const { llm } = setUp({ slow, second: good() });
    expect(await llm.generate(request)).toMatchObject({ ok: true, model: "second" });
    expect(slow.requests).toHaveLength(1);
    expect(slow.requests[0]?.signal.aborted).toBe(true);
  });

  it.each(["not json", '{"other":1}'])("reports malformed output: %s", async (text) => {
    const second = good();
    const { llm } = setUp({ first: createFakeProvider(() => text), second });
    expect(await llm.generate(request)).toEqual({ ok: false, reason: "malformed" });
    expect(second.requests).toHaveLength(0);
  });

  it("reports when nobody answers", async () => {
    const { llm } = setUp({ only: failing("unavailable") });
    expect(await llm.generate(request)).toEqual({ ok: false, reason: "unavailable" });
  });

  it("slows the clock at 80% of the day and stops at 100%", async () => {
    const m = good();
    const { llm, pass } = setUp({ m }, 10);
    expect(llm.status()).toEqual({ slowdown: 1, exhausted: false });
    for (let i = 0; i < 8; i++) await llm.generate(request);
    expect(llm.status()).toEqual({ slowdown: 2, exhausted: false });
    for (let i = 0; i < 2; i++) await llm.generate(request);
    pass(1);
    expect(llm.status()).toMatchObject({ exhausted: true });
    expect(await llm.generate(request)).toEqual({ ok: false, reason: "exhausted" });
    expect(m.requests).toHaveLength(10);
  });
});
