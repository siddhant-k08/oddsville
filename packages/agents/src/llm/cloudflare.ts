import { z } from "zod";
import { kindForStatus, ProviderError, type Provider } from "./types";

/** Workers AI answers either as a chat completion or, for older models, with `response`. */
const Reply = z.object({
  result: z.object({
    response: z.union([z.string(), z.record(z.string(), z.unknown())]).optional(),
    choices: z.array(z.object({ message: z.object({ content: z.string().nullish() }) })).optional(),
    usage: z.object({ total_tokens: z.number() }).optional(),
  }),
});

type Options = {
  accountId: string;
  token: string;
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
};

export function createCloudflareProvider({ accountId, token, fetch: send = fetch }: Options): Provider {
  return {
    async generate({ model, system, prompt, jsonSchema, temperature, signal }) {
      const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${model}`;
      const response = await send(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        signal,
        body: JSON.stringify({
          messages: [
            // JSON mode does not guarantee the schema, so the model is told it as well.
            { role: "system", content: `${system}\nReply with JSON only, matching this schema: ${JSON.stringify(jsonSchema)}` },
            { role: "user", content: prompt },
          ],
          response_format: { type: "json_schema", json_schema: jsonSchema },
          temperature,
          max_tokens: 1500,
          chat_template_kwargs: { enable_thinking: false },
        }),
      });
      if (!response.ok) {
        throw new ProviderError(kindForStatus(response.status), `Workers AI replied ${response.status}`);
      }
      const parsed = Reply.safeParse(await response.json());
      const result = parsed.success ? parsed.data.result : undefined;
      const content = result?.choices?.[0]?.message.content ?? result?.response;
      if (!content) throw new ProviderError("failed", "Workers AI reply had no text");
      const text = typeof content === "string" ? content : JSON.stringify(content);
      const tokens = result?.usage?.total_tokens;
      return tokens === undefined ? { text } : { text, tokens };
    },
  };
}
