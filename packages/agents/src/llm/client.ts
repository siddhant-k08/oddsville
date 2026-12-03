import type { z } from "zod";
import type { Budget } from "./budget";
import { estimateTokens, ProviderError, type Provider, type Tier } from "./types";

const REST_MS = 60_000;
const BACKOFF_MS = 500;
const SLOW_AT = 0.8;

export type LlmRequest<T> = {
  tier: Tier;
  system: string;
  prompt: string;
  jsonSchema: unknown;
  parse: z.ZodType<T>;
};

export type LlmFailure = "exhausted" | "unavailable" | "malformed";
export type LlmResult<T> = { ok: true; data: T; model: string } | { ok: false; reason: LlmFailure };

export type LlmOptions = {
  chains: Record<Tier, string[]>;
  provider: (model: string) => Provider;
  budget: Budget;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
  temperature?: number;
  log?: (message: string) => void;
};

async function withTimeout<T>(ms: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new ProviderError("timeout", `no reply in ${ms} ms`));
    }, ms);
  });
  try {
    return await Promise.race([run(controller.signal), expired]);
  } finally {
    clearTimeout(timer);
  }
}

function readJson<T>(text: string, schema: z.ZodType<T>): { data: T } | null {
  const body = text.trim().replace(/^```(?:json)?\s*/, "").replace(/\s*```$/, "");
  try {
    const parsed = schema.safeParse(JSON.parse(body));
    return parsed.success ? { data: parsed.data } : null;
  } catch {
    return null;
  }
}

/** Walks a tier's model chain within the budget until one of them answers. */
export function createLlm(options: LlmOptions) {
  const { chains, provider, budget } = options;
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const timeoutMs = options.timeoutMs ?? 20_000;
  const temperature = options.temperature ?? 0.3;
  const log = options.log ?? (() => {});
  const hasDailyRoom = (tier: Tier) => chains[tier].some((m) => budget.hasDailyRoom(m, now()));

  async function generate<T>(request: LlmRequest<T>): Promise<LlmResult<T>> {
    const { tier, system, prompt, jsonSchema, parse } = request;
    if (!hasDailyRoom(tier)) return { ok: false, reason: "exhausted" };
    const estimate = estimateTokens(system + prompt);

    for (const model of chains[tier]) {
      for (let attempt = 1; attempt <= 2; attempt++) {
        if (!budget.canUse(model, estimate, now())) break;
        const entry = budget.record(model, estimate, now());
        try {
          const reply = await withTimeout(timeoutMs, (signal) =>
            provider(model).generate({ model, system, prompt, jsonSchema, temperature, signal }),
          );
          if (reply.tokens !== undefined) entry.tokens = reply.tokens;
          const read = readJson(reply.text, parse);
          if (read) return { ok: true, data: read.data, model };
          log(`${model}: malformed reply`);
          return { ok: false, reason: "malformed" };
        } catch (error) {
          const kind = error instanceof ProviderError ? error.kind : "failed";
          log(`${model}: ${kind}: ${error instanceof Error ? error.message.slice(0, 200) : String(error)}`);
          if (kind === "rate_limited" || kind === "unavailable") budget.rest(model, now() + REST_MS);
          if (kind !== "failed" || attempt === 2) break;
          await sleep(BACKOFF_MS);
        }
      }
    }
    return { ok: false, reason: "unavailable" };
  }

  return {
    generate,
    /** For the world loop: slow the clock near the daily limit, stop thinking at it. */
    status() {
      const slowdown: 1 | 2 = budget.pressure(chains.routine, now()) >= SLOW_AT ? 2 : 1;
      return { slowdown, exhausted: !hasDailyRoom("routine") };
    },
  };
}
export type Llm = ReturnType<typeof createLlm>;
