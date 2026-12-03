import { describe, expect, it } from "vitest";
import { createCloudflareProvider } from "./cloudflare";
import { createGeminiProvider } from "./gemini";

const request = {
  model: "m",
  system: "be brief",
  prompt: "hello",
  jsonSchema: { type: "object" },
  temperature: 0.3,
  signal: new AbortController().signal,
};

describe("gemini provider", () => {
  it("asks for JSON in the given schema", async () => {
    let sent: unknown;
    const provider = createGeminiProvider(async (params) => {
      sent = params;
      return { text: '{"a":1}', usageMetadata: { totalTokenCount: 42 } };
    });
    expect(await provider.generate(request)).toEqual({ text: '{"a":1}', tokens: 42 });
    expect(sent).toMatchObject({
      model: "m",
      contents: "hello",
      config: {
        systemInstruction: "be brief",
        temperature: 0.3,
        responseMimeType: "application/json",
        responseJsonSchema: { type: "object" },
      },
    });
  });

  it.each([
    [429, "rate_limited"],
    [503, "unavailable"],
    [500, "unavailable"],
    [400, "failed"],
  ])("names a %i error %s", async (status, kind) => {
    const provider = createGeminiProvider(async () => {
      throw Object.assign(new Error("nope"), { status });
    });
    await expect(provider.generate(request)).rejects.toMatchObject({ kind });
  });
});

describe("cloudflare provider", () => {
  const reply = (body: unknown, status = 200) => async () => new Response(JSON.stringify(body), { status });

  it("calls the account's model and reads a chat completion", async () => {
    let url = "";
    let init: RequestInit | undefined;
    const provider = createCloudflareProvider({
      accountId: "acct",
      token: "tok",
      fetch: async (u, i) => {
        url = String(u);
        init = i;
        const result = { choices: [{ message: { content: '{"a":1}' } }], usage: { total_tokens: 7 } };
        return new Response(JSON.stringify({ success: true, result }));
      },
    });
    expect(await provider.generate({ ...request, model: "@cf/x/y" })).toEqual({ text: '{"a":1}', tokens: 7 });
    expect(url).toBe("https://api.cloudflare.com/client/v4/accounts/acct/ai/run/@cf/x/y");
    expect(init?.headers).toMatchObject({ Authorization: "Bearer tok" });
    const body = JSON.parse(String(init?.body));
    expect(body.response_format).toEqual({ type: "json_schema", json_schema: { type: "object" } });
    expect(body.messages[1]).toEqual({ role: "user", content: "hello" });
  });

  it("also reads the older reply shape with a parsed object", async () => {
    const fetch = reply({ success: true, result: { response: { a: 1 } } });
    const provider = createCloudflareProvider({ accountId: "a", token: "t", fetch });
    expect(await provider.generate(request)).toEqual({ text: '{"a":1}' });
  });

  it.each([
    [429, "rate_limited"],
    [502, "unavailable"],
    [403, "failed"],
  ])("names a %i reply %s", async (status, kind) => {
    const provider = createCloudflareProvider({ accountId: "a", token: "t", fetch: reply({}, status) });
    await expect(provider.generate(request)).rejects.toMatchObject({ kind });
  });

  it("fails on a reply with no text", async () => {
    const provider = createCloudflareProvider({ accountId: "a", token: "t", fetch: reply({ success: true, result: {} }) });
    await expect(provider.generate(request)).rejects.toMatchObject({ kind: "failed" });
  });
});
