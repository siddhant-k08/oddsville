export type Tier = "routine" | "important";

export type GenerateRequest = {
  model: string;
  system: string;
  prompt: string;
  jsonSchema: unknown;
  temperature: number;
  signal: AbortSignal;
};

export type Provider = {
  generate(request: GenerateRequest): Promise<{ text: string; tokens?: number }>;
};

export type FailureKind = "rate_limited" | "unavailable" | "timeout" | "failed";

export class ProviderError extends Error {
  constructor(
    readonly kind: FailureKind,
    message: string,
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

export function kindForStatus(status: number | undefined): FailureKind {
  if (status === 429) return "rate_limited";
  if (status !== undefined && status >= 500) return "unavailable";
  return "failed";
}

/** Rough count, good enough to stay inside per-minute token limits. */
export const estimateTokens = (text: string): number => Math.ceil(text.length / 4);
