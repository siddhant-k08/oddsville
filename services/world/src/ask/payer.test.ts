import { createScratchDb, type ScratchDb } from "@oddsville/db/testing";
import { heroScenario } from "@oddsville/engine";
import { PrivateKey } from "@x402/hedera";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startService, type Service } from "../service";
import { fakeBrain } from "../testing/fake";
import { fakeFacilitator } from "../testing/x402";
import { hederaPayer } from "./demo";

let scratch: ScratchDb;
const services: Service[] = [];
beforeAll(async () => {
  scratch = await createScratchDb();
});
afterAll(async () => {
  for (const service of services) await service.stop();
  await scratch.drop();
});

/** The real paying client against the real routes; only Blocky402, Hedera and the model are faked. */
async function townSelling(asset: string, amount: string) {
  await scratch.reset();
  let sequence = 0;
  const service = await startService({
    db: scratch.db,
    config: heroScenario().config,
    brain: fakeBrain(({ prompt }) => (prompt.includes("The stranger paid") ? '{"mode":"truth","text":"Yes."}' : '{"actions":[]}')).brain,
    submit: async () => ({ transactionId: "t", consensusTimestamp: `300.00000000${++sequence}`, sequenceNumber: sequence }),
    topics: { world: "0.0.1", receipts: "0.0.2" },
    port: 0,
    tickMs: 60_000,
    drainMs: 60_000,
    log: () => {},
    ask: { scenario: heroScenario().scenario, facilitator: fakeFacilitator().client, payTo: "0.0.100", asset, amount, priceLabel: "x", ownAccounts: [] },
  });
  services.push(service);
  return `http://127.0.0.1:${service.port}`;
}

const wallet = { accountId: "0.0.5005", privateKey: `0x${PrivateKey.generateECDSA().toStringRaw()}` };

describe("hederaPayer", () => {
  it.each([
    ["test USDC", "0.0.429274", "100000"],
    ["test HBAR", "0.0.0", "10000000"],
  ])("signs and pays in %s", async (_name, asset, amount) => {
    const baseUrl = await townSelling(asset, amount);
    const response = await hederaPayer({ ...wallet, baseUrl, asset, maxAmount: amount })("mara", "Staying?");
    expect(response.status).toBe(200);
    expect(response.headers.get("payment-response")).toBeTruthy();
  });

  it("will not pay more than it was told to", async () => {
    const baseUrl = await townSelling("0.0.429274", "100000");
    const pay = hederaPayer({ ...wallet, baseUrl, asset: "0.0.429274", maxAmount: "99999" });
    await expect(pay("mara", "Staying?")).rejects.toThrow(/spendControls/);
  });
});
