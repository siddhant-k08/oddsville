import { listProofLinks } from "@oddsville/db";
import { createScratchDb, type ScratchDb } from "@oddsville/db/testing";
import { heroScenario } from "@oddsville/engine";
import { hashscanTopic, type Submit } from "@oddsville/hedera";
import { ServerMessage, Snapshot } from "@oddsville/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startService, type Service } from "./service";
import { fakeBrain } from "./testing/fake";
import { fakeFacilitator } from "./testing/x402";

let scratch: ScratchDb;
let service: Service;
let sequence = 0;

const submit: Submit = async () => {
  sequence++;
  return { transactionId: `tx-${sequence}`, consensusTimestamp: `100.00000000${sequence}`, sequenceNumber: sequence };
};

beforeAll(async () => {
  scratch = await createScratchDb();
  service = await startService({
    db: scratch.db,
    config: heroScenario().config,
    brain: fakeBrain().brain,
    submit,
    topics: { world: "0.0.1", receipts: "0.0.2" },
    port: 0,
    tickMs: 10,
    drainMs: 10,
    log: () => {},
    ask: {
      scenario: heroScenario().scenario,
      facilitator: fakeFacilitator().client,
      payTo: "0.0.100",
      asset: "0.0.429274",
      amount: "100000",
      priceLabel: "0.10 USDC",
      ownAccounts: [],
      demo: { pay: async () => new Response("{}", { status: 503 }), perHour: 5 },
    },
  });
});
afterAll(async () => {
  await service.stop();
  await scratch.drop();
});

const get = (path: string) => fetch(`http://127.0.0.1:${service.port}${path}`);

describe("world service", () => {
  it("pushes a snapshot, then ticks and confirmed log entries, over the websocket", async () => {
    const seen = new Map<string, ServerMessage>();
    const socket = new WebSocket(`ws://127.0.0.1:${service.port}/ws`);
    await new Promise<void>((done, fail) => {
      socket.on("error", fail);
      socket.on("message", (data) => {
        const message = ServerMessage.parse(JSON.parse(String(data)));
        if (message.type === "log" && message.entries.length === 0) return;
        if (!seen.has(message.type)) seen.set(message.type, message);
        if (seen.size === 3) done();
      });
    });
    socket.close();
    expect([...seen.keys()][0]).toBe("snapshot");
    const log = seen.get("log");
    expect(log?.type === "log" && log.entries[0]?.url).toContain("hashscan.io/testnet/transaction/100.");
  });

  it("serves the snapshot to the web app", async () => {
    const response = await get("/snapshot");
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    const snapshot = Snapshot.parse(await response.json());
    expect(snapshot.residents).toHaveLength(6);
  });

  it("reports health with the counts that matter for a long run", async () => {
    const response = await get("/health");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, turns: { failed: 0 }, hcs: { failures: 0 } });
  });

  it("asks for payment over HTTP, in a way a browser page can read", async () => {
    const response = await fetch(`http://127.0.0.1:${service.port}/residents/dev/ask`, { method: "POST" });
    expect(response.status).toBe(402);
    expect(response.headers.get("payment-required")).toBeTruthy();
    expect(response.headers.get("access-control-expose-headers")).toContain("payment-required");
  });

  it("offers the demo payer", async () => {
    const response = await fetch(`http://127.0.0.1:${service.port}/demo/ask`, {
      method: "POST",
      body: JSON.stringify({ residentId: "dev", question: "Staying?" }),
    });
    expect(response.status).toBe(503);
  });

  it("answers the HEAD requests uptime monitors send", async () => {
    const response = await fetch(`http://127.0.0.1:${service.port}/health`, { method: "HEAD" });
    expect(response.status).toBe(200);
  });

  it("quotes its public https address when a proxy terminates TLS", async () => {
    const response = await fetch(`http://127.0.0.1:${service.port}/residents/dev/ask`, {
      method: "POST",
      headers: { "x-forwarded-proto": "https" },
    });
    const required = JSON.parse(Buffer.from(response.headers.get("payment-required") ?? "", "base64").toString());
    expect(required.resource.url).toMatch(/^https:/);
  });

  it("keeps a proof link for each of its topics", async () => {
    const urls = (await listProofLinks(scratch.db)).map((l) => l.url);
    expect(urls).toEqual(expect.arrayContaining([hashscanTopic("0.0.1"), hashscanTopic("0.0.2")]));
  });

  it("answers at its bare address, where a monitor may be pointed", async () => {
    const response = await get("/");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ name: "oddsville world", health: "/health", snapshot: "/snapshot" });
  });

  it("answers unknown paths with 404", async () => {
    expect((await get("/nope")).status).toBe(404);
  });
});
