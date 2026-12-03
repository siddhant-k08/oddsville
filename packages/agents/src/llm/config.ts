import { z } from "zod";
import { createBudget, Limits, type Usage } from "./budget";
import { createCloudflareProvider } from "./cloudflare";
import { createLlm, type LlmOptions } from "./client";
import { geminiProvider } from "./gemini";
import type { Provider, Tier } from "./types";

const Env = z.object({
  GEMINI_API_KEY: z.string().optional(),
  LLM_ROUTINE_MODELS: z.string(),
  LLM_IMPORTANT_MODELS: z.string(),
  LLM_LIMITS: z.string(),
  CLOUDFLARE_ACCOUNT_ID: z.string().optional(),
  CLOUDFLARE_API_TOKEN: z.string().optional(),
  CLOUDFLARE_MODEL: z.string().optional(),
});

const list = (text: string) => text.split(",").map((s) => s.trim()).filter(Boolean);

/** Entries look like model:rpm:tpm:rpd. */
function parseLimits(text: string): Record<string, Limits> {
  return Object.fromEntries(
    list(text).map((entry) => {
      const [model = "", rpm, tpm, rpd] = entry.split(":");
      return [model, Limits.parse({ rpm: Number(rpm), tpm: Number(tpm), rpd: Number(rpd) })];
    }),
  );
}

export function llmConfig(env: Record<string, string | undefined>) {
  const vars = Env.parse(env);
  const geminiKey = vars.GEMINI_API_KEY || undefined;
  const { CLOUDFLARE_ACCOUNT_ID: accountId, CLOUDFLARE_API_TOKEN: token, CLOUDFLARE_MODEL: fallback } = vars;
  const cloudflare = accountId && token && fallback ? { accountId, token, model: fallback } : undefined;
  const limits = parseLimits(vars.LLM_LIMITS);

  const chain = (models: string) => {
    const full = [...(geminiKey ? list(models) : []), ...(cloudflare ? [cloudflare.model] : [])];
    const unique = [...new Set(full)];
    if (unique.length === 0) throw new Error("no model provider is configured");
    for (const model of unique) if (!limits[model]) throw new Error(`LLM_LIMITS has no entry for ${model}`);
    return unique;
  };
  const chains: Record<Tier, string[]> = {
    routine: chain(vars.LLM_ROUTINE_MODELS),
    important: chain(vars.LLM_IMPORTANT_MODELS),
  };
  return { geminiKey, cloudflare, chains, limits };
}

export function llmFromEnv(
  env: Record<string, string | undefined>,
  options: Pick<LlmOptions, "log" | "temperature"> & { usage?: Usage } = {},
) {
  const config = llmConfig(env);
  const gemini = config.geminiKey ? geminiProvider(config.geminiKey) : undefined;
  const cloudflare = config.cloudflare ? createCloudflareProvider(config.cloudflare) : undefined;
  const provider = (model: string): Provider => {
    const chosen = model.startsWith("@cf/") ? cloudflare : gemini;
    if (!chosen) throw new Error(`no provider for ${model}`);
    return chosen;
  };
  const budget = createBudget(config.limits, options.usage);
  const llm = createLlm({ ...options, chains: config.chains, provider, budget });
  return { llm, budget, config, provider };
}
