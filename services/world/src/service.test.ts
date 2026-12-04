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
import type { RecordStore } from "@oddsville/ens";
import type { Venue } from "@oddsville/uniswap";

let scratch: ScratchDb;
let service: Service;
let sequence = 0;
const records = new Map<string, Record<string, string>>();
const store: RecordStore = {
  read: async (id) => ({ ...records.get(id) }),
  write: async (id, _as, next) => {
    records.set(id, { ...records.get(id), ...next });
    return "0xabc";
  },
};

const synced: string[][] = [];
const venue = {
  sync: async (markets: { id: string }[]) => {
    synced.push(markets.map((m) => m.id));
  },
  readPrices: async () => ({ "m-1": 0.64 }),
  prices: () => ({ "m-1": 0.64 }),
  pools: () => ({}),
  trade: async () => undefined,
  residentAddress: (id: string) => `0x${id.padEnd(40, "0").slice(0, 40).replace(/[^0-9a-f]/g, "0")}`,
  addResident: () => {},
  holdings: async () => new Map(),
} as unknown as Venue;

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
    ens: { store, parent: "oddsville.eth", writes: true, perHour: 100, everyMs: 10, hasName: () => true },
    uniswap: { venue, contracts: { odd: "0xodd", hook: "0xhook" }, everyMs: 10 },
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
    expect(snapshot.about).toEqual({
      ask: { asset: "0.0.429274", amount: "100000", symbol: "USDC", decimals: 6, demo: true },
      broker: null,
      ens: { parent: "oddsville.eth" },
    });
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

  it("keeps residents' ENS records and shows where to find them", async () => {
    await expect.poll(() => records.get("mara")?.["oddsville.mood"], { timeout: 5000 }).toBeTruthy();
    const body = (await (await get("/ens")).json()) as { residents: unknown[] };
    expect(body).toMatchObject({ parent: "oddsville.eth", writes: true });
    expect(body.residents).toContainEqual(expect.objectContaining({ id: "mara", name: "mara.oddsville.eth", profile: "https://sepolia.app.ens.domains/mara.oddsville.eth" }));
    await expect.poll(async () => (await listProofLinks(scratch.db)).some((l) => l.network === "sepolia")).toBe(true);
  });

  it("keeps the pools in step with the markets and shows their prices", async () => {
    await expect.poll(() => synced.length, { timeout: 5000 }).toBeGreaterThan(0);
    const body = (await (await get("/uniswap")).json()) as { hook: string; prices: Record<string, number> };
    expect(body).toMatchObject({ hook: "0xhook", prices: { "m-1": 0.64 } });
    expect(Snapshot.parse(await (await get("/snapshot")).json()).prices).toEqual({ "m-1": 0.64 });
  });

  it("answers unknown paths with 404", async () => {
    expect((await get("/nope")).status).toBe(404);
  });
});
