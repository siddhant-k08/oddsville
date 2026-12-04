import { agentCard, loadAgentIds, registrationFile, type AgentFacts, type AgentIds } from "@oddsville/ens";
import { Hono, type Context } from "hono";
import type { Town } from "./town";

type Options = {
  town: Pick<Town, "view">;
  parent: string;
  base: string;
  /** Residents' own Hedera accounts: only they have a registration and a card. */
  accounts: Record<string, string>;
  asset: string;
  price: string;
  ids?: AgentIds;
};

/** What each resident's ERC-8004 entry and ENS name point to: `/agents/:id/registration.json` and `agent-card.json`. */
export function agentFileRoutes({ town, parent, base, accounts, asset, price, ids = loadAgentIds() }: Options) {
  const app = new Hono();
  const serve = (build: (facts: AgentFacts) => object) => (c: Context) => {
    const id = c.req.param("id") ?? "";
    const resident = town.view().residents.find((r) => r.id === id);
    const account = accounts[id];
    if (!resident || !account) return c.json({ error: "no such agent" }, 404);
    c.header("access-control-allow-origin", "*");
    return c.json(build({ id, name: resident.name, job: resident.job, ensName: `${id}.${parent}`, base: base.replace(/\/$/, ""), account, asset, price, agentId: ids[id] }));
  };
  app.get("/agents/:id/registration.json", serve(registrationFile));
  app.get("/agents/:id/agent-card.json", serve(agentCard));
  return app;
}
