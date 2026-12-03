import { createBudget, createFakeProvider, createLlm, type GenerateRequest, type Usage } from "@oddsville/agents";

type Reply = (request: GenerateRequest) => string | Promise<string>;

export const nothingToSay: Reply = () => '{"actions":[]}';

export function fakeBrain(reply: Reply = nothingToSay, rpd = 10_000) {
  const provider = createFakeProvider(reply);
  const brain = (usage: Usage) => {
    const budget = createBudget({ fake: { rpm: 10_000, tpm: 100_000_000, rpd } }, usage);
    const llm = createLlm({
      chains: { routine: ["fake"], important: ["fake"] },
      provider: () => provider,
      budget,
      timeoutMs: 60_000,
    });
    return { llm, budget };
  };
  return { brain, provider };
}

/** Answers the same action for every resident the turn asks about. */
export const everyone =
  (action: unknown): Reply =>
  ({ prompt }) => {
    const ids = [...prompt.matchAll(/^## ([a-z-]+):/gm)].map((m) => m[1]);
    return JSON.stringify({ actions: ids.map((residentId) => ({ residentId, action })) });
  };
