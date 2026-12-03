import { describe, expect, it } from "vitest";
import { llmConfig } from "./config";

const env = {
  GEMINI_API_KEY: "g",
  LLM_ROUTINE_MODELS: "gemma-a, gemma-b",
  LLM_IMPORTANT_MODELS: "flash",
  LLM_LIMITS: "gemma-a:30:16000:100,gemma-b:30:16000:100,flash:15:250000:500,@cf/x/y:300:100000:200",
  CLOUDFLARE_ACCOUNT_ID: "a",
  CLOUDFLARE_API_TOKEN: "t",
  CLOUDFLARE_MODEL: "@cf/x/y",
};

describe("llmConfig", () => {
  it("ends every chain with the Cloudflare fallback", () => {
    const config = llmConfig(env);
    expect(config.chains).toEqual({ routine: ["gemma-a", "gemma-b", "@cf/x/y"], important: ["flash", "@cf/x/y"] });
    expect(config.limits["gemma-a"]).toEqual({ rpm: 30, tpm: 16000, rpd: 100 });
  });

  it("works without Cloudflare", () => {
    const config = llmConfig({ ...env, CLOUDFLARE_API_TOKEN: "" });
    expect(config.chains.routine).toEqual(["gemma-a", "gemma-b"]);
    expect(config.cloudflare).toBeUndefined();
  });

  it.each<[string, Record<string, string>]>([
    ["a model without limits", { LLM_ROUTINE_MODELS: "unknown" }],
    ["a broken limit entry", { LLM_LIMITS: "gemma-a:30" }],
    ["no provider at all", { GEMINI_API_KEY: "", CLOUDFLARE_API_TOKEN: "" }],
  ])("refuses %s", (_name, patch) => {
    expect(() => llmConfig({ ...env, ...patch })).toThrow();
  });
});
