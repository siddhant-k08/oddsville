import { listProofLinks, pendingCount, readEvents } from "@oddsville/db";
import { createScratchDb, type ScratchDb } from "@oddsville/db/testing";
import type { WorldEvent } from "@oddsville/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDrainer, recordEvents } from "./pipeline";
import type { Submit } from "./submit";

let scratch: ScratchDb;
beforeAll(async () => {
  scratch = await createScratchDb();
});
afterAll(async () => {
  await scratch.drop();
});
beforeEach(async () => {
  await scratch.reset();
});

const at = { tick: 1, day: 1, minute: 370 };
const rent: WorldEvent = { ...at, id: "e-1", type: "rent_paid", residentId: "mara", amount: 20 };
const resolved: WorldEvent = { ...at, id: "e-2", type: "market_resolved", marketId: "m-1", outcome: "no" };
const topics = { world: "0.0.100", receipts: "0.0.200" };

function fakeHedera() {
  const sent: { topicId: string; body: string }[] = [];
  let failures = 0;
  let sequence = 0;
  const submit: Submit = async (topicId, body) => {
    if (failures > 0) {
      failures--;
      throw new Error("BUSY");
    }
    sent.push({ topicId, body });
    sequence++;
    return { transactionId: `tx-${sequence}`, consensusTimestamp: `1000.00000000${sequence}`, sequenceNumber: sequence };
  };
  return { submit, sent, failNext: (n: number) => (failures = n) };
}

function setUp() {
  const hedera = fakeHedera();
  let time = Date.now() + 1000;
  const drain = createDrainer({ db: scratch.db, submit: hedera.submit, topics, now: () => time });
  return { hedera, drain, pass: (ms: number) => (time += ms) };
}

describe("hcs pipeline", () => {
  it("stores and queues events before anything is sent", async () => {
    await recordEvents(scratch.db, [rent, resolved]);
    expect(await readEvents(scratch.db)).toHaveLength(2);
    expect(await pendingCount(scratch.db)).toBe(2);
  });

  it("stores nothing if the events cannot all be stored", async () => {
    await recordEvents(scratch.db, [rent]);
    await expect(recordEvents(scratch.db, [resolved, rent])).rejects.toThrow();
    expect(await readEvents(scratch.db)).toHaveLength(1);
    expect(await pendingCount(scratch.db)).toBe(1);
  });

  it("sends in order, writes consensus back and keeps a proof link per message", async () => {
    const { hedera, drain } = setUp();
    await recordEvents(scratch.db, [rent, resolved]);
    expect(await drain()).toEqual({ sent: 2, failed: false });
    expect(hedera.sent.map((s) => s.topicId)).toEqual([topics.world, topics.world]);
    const stored = await readEvents(scratch.db);
    expect(stored.map((s) => [s.sequenceNumber, s.consensusTimestamp])).toEqual([
      [1, "1000.000000001"],
      [2, "1000.000000002"],
    ]);
    expect(await listProofLinks(scratch.db)).toMatchObject([
      { feature: "world_events", url: "https://hashscan.io/testnet/transaction/1000.000000001" },
      { feature: "market_resolved", url: "https://hashscan.io/testnet/transaction/1000.000000002" },
    ]);
    expect(await pendingCount(scratch.db)).toBe(0);
  });

  it("stops at a failure and picks up from there after the pause", async () => {
    const { hedera, drain, pass } = setUp();
    await recordEvents(scratch.db, [rent, resolved]);
    hedera.failNext(1);
    expect(await drain()).toEqual({ sent: 0, failed: true });
    expect(await drain()).toEqual({ sent: 0, failed: false });
    pass(1000);
    expect(await drain()).toEqual({ sent: 2, failed: false });
    expect(hedera.sent.map((s) => s.body.match(/"id":"(e-\d)"/)?.[1])).toEqual(["e-1", "e-2"]);
  });

  it("gives up on a send that never answers, and says why", async () => {
    const errors: string[] = [];
    const drain = createDrainer({
      db: scratch.db,
      submit: () => new Promise(() => {}),
      topics,
      submitTimeoutMs: 20,
      onError: (message) => errors.push(message),
    });
    await recordEvents(scratch.db, [rent]);
    expect(await drain()).toEqual({ sent: 0, failed: true });
    expect(errors[0]).toMatch(/no answer/);
  });

  it("never sends the same message twice when drained twice at once", async () => {
    const { hedera, drain } = setUp();
    await recordEvents(scratch.db, [rent]);
    await Promise.all([drain(), drain()]);
    expect(hedera.sent).toHaveLength(1);
  });
});
