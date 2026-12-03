import type { GenerateRequest, Provider } from "./types";

/** A provider for tests and offline runs. Records every request it gets. */
export function createFakeProvider(reply: (request: GenerateRequest) => string | Promise<string>) {
  const requests: GenerateRequest[] = [];
  const provider: Provider = {
    async generate(request) {
      requests.push(request);
      return { text: await reply(request) };
    },
  };
  return { ...provider, requests };
}
