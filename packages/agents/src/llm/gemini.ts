import { GoogleGenAI, type GenerateContentParameters } from "@google/genai";
import { kindForStatus, ProviderError, type Provider } from "./types";

type GenerateContent = (
  params: GenerateContentParameters,
) => Promise<{ text?: string | undefined; usageMetadata?: { totalTokenCount?: number } | undefined }>;

const statusOf = (error: unknown): number | undefined =>
  typeof error === "object" && error !== null && "status" in error && typeof error.status === "number"
    ? error.status
    : undefined;

/** Gemini API, which also serves the Gemma models. */
export function createGeminiProvider(generateContent: GenerateContent): Provider {
  return {
    async generate({ model, system, prompt, jsonSchema, temperature, signal }) {
      const response = await generateContent({
        model,
        contents: prompt,
        config: {
          systemInstruction: system,
          temperature,
          responseMimeType: "application/json",
          responseJsonSchema: jsonSchema,
          abortSignal: signal,
        },
      }).catch((error: unknown) => {
        throw new ProviderError(kindForStatus(statusOf(error)), error instanceof Error ? error.message : "request failed");
      });
      if (!response.text) throw new ProviderError("failed", "empty reply");
      const tokens = response.usageMetadata?.totalTokenCount;
      return tokens === undefined ? { text: response.text } : { text: response.text, tokens };
    },
  };
}

export function geminiProvider(apiKey: string): Provider {
  const ai = new GoogleGenAI({ apiKey });
  return createGeminiProvider((params) => ai.models.generateContent(params));
}
