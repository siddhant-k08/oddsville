import { describe, expect, it } from "vitest";
import { agentFileRoutes } from "./agent-files";
import type { Town } from "./town";

const town = { view: () => ({ residents: [{ id: "dev", name: "Dev", job: "Co-baker" }, { id: "ada", name: "Ada", job: "Barista" }] }) } as unknown as Pick<Town, "view">;
const app = agentFileRoutes({ town, parent: "oddsville.eth", base: "https://town.example/", accounts: { dev: "0.0.2" }, asset: "0.0.429274", price: "0.10 USDC", ids: { dev: 4 } });

describe("agent files", () => {
  it("serves a resident's registration file and card", async () => {
    const file = (await (await app.request("/agents/dev/registration.json")).json()) as { registrations: unknown[]; services: unknown[] };
    expect(file.registrations).toMatchObject([{ agentId: 4 }]);
    expect(file.services).toContainEqual({ name: "ENS", endpoint: "dev.oddsville.eth" });
    expect(await (await app.request("/agents/dev/agent-card.json")).json()).toMatchObject({ name: "Dev", supportedInterfaces: [{ url: "https://town.example/residents/dev/ask" }] });
  });

  it("has none for residents without their own account", async () => {
    expect((await app.request("/agents/ada/agent-card.json")).status).toBe(404);
    expect((await app.request("/agents/nobody/registration.json")).status).toBe(404);
  });
});
