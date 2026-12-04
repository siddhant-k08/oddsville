import type { WorldEvent } from "@oddsville/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  addGift,
  addProofLink,
  findGuest,
  giftTotals,
  guestsFromIp,
  hasGifts,
  insertGuest,
  renameGuest,
  touchClaim,
  closingConsensus,
  decidingConsensus,
  backoffMs,
  acquireLease,
  confirmEvents,
  enqueue,
  findReceipt,
  insertReceipt,
  judgeTips,
  markRefunded,
  tipRecords,
  tipsToRefund,
  receiptConfirmed,
  releaseLease,
  settledCount,
  settleReceipt,
  hasEvents,
  loadState,
  recentConfirmed,
  saveState,
  insertEvents,
  listProofLinks,
  markDone,
  markFailed,
  oldestPending,
  pendingCount,
  insertLedger,
  markRevealed,
  readLedger,
  revealedAnswers,
  readEvents,
  recentEvents,
  unrevealedReceipts,
} from "./index";
import { createScratchDb, type ScratchDb } from "./testing";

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

const event = (id: string, tick = 1): WorldEvent => ({
  id,
  tick,
  day: 1,
  minute: 370,
  type: "rent_paid",
  residentId: "mara",
  amount: 20,
});
const job = (body: string) => ({ topic: "world" as const, body, eventIds: [], feature: "world_events" });

describe("events", () => {
  it("stores events and reads them back in the order they happened", async () => {
    await insertEvents(scratch.db, [event("e-2", 1), event("e-10", 2)]);
    const stored = await readEvents(scratch.db);
    expect(stored.map((s) => s.event.id)).toEqual(["e-2", "e-10"]);
    expect(stored[0]).toMatchObject({ event: event("e-2", 1), consensusTimestamp: null, sequenceNumber: null });
  });

  it("refuses a second event with the same id", async () => {
    await insertEvents(scratch.db, [event("e-1")]);
    await expect(insertEvents(scratch.db, [event("e-1")])).rejects.toThrow();
  });

  it("writes back where and when consensus happened", async () => {
    await insertEvents(scratch.db, [event("e-1"), event("e-2")]);
    await confirmEvents(scratch.db, ["e-1"], { topicId: "0.0.5", consensusTimestamp: "1.000000002", sequenceNumber: 7 });
    const [first, second] = await readEvents(scratch.db);
    expect(first).toMatchObject({ topicId: "0.0.5", consensusTimestamp: "1.000000002", sequenceNumber: 7 });
    expect(second?.consensusTimestamp).toBeNull();
  });

  it("knows whether any town has written here", async () => {
    expect(await hasEvents(scratch.db)).toBe(false);
    await insertEvents(scratch.db, [event("e-1")]);
    expect(await hasEvents(scratch.db)).toBe(true);
  });

  it("lists the latest confirmed events, newest first", async () => {
    await insertEvents(scratch.db, [event("e-1"), event("e-2"), event("e-3")]);
    await confirmEvents(scratch.db, ["e-1", "e-2"], { topicId: "0.0.5", consensusTimestamp: "1.2", sequenceNumber: 1 });
    const recent = await recentConfirmed(scratch.db, 1);
    expect(recent.map((r) => r.event.id)).toEqual(["e-2"]);
    expect(recent[0]?.consensusTimestamp).toBe("1.2");
  });

  it("finds when Hedera confirmed that a market closed", async () => {
    const closed = (id: string, marketId: string): WorldEvent => ({ id, tick: 1, day: 1, minute: 370, type: "market_closed", marketId });
    await insertEvents(scratch.db, [closed("c-1", "m-1"), closed("c-2", "m-2")]);
    expect(await closingConsensus(scratch.db, "m-1")).toBeUndefined();
    await confirmEvents(scratch.db, ["c-1"], { topicId: "0.0.5", consensusTimestamp: "9.000000001", sequenceNumber: 3 });
    expect(await closingConsensus(scratch.db, "m-1")).toBe("9.000000001");
    expect(await closingConsensus(scratch.db, "m-2")).toBeUndefined();
  });

  it("finds when Hedera confirmed a market's result, or its calling off", async () => {
    const resolved: WorldEvent = { id: "r-9", tick: 2, day: 1, minute: 380, type: "market_resolved", marketId: "m-9", outcome: "no" };
    const closed: WorldEvent = { id: "c-9", tick: 1, day: 1, minute: 370, type: "market_closed", marketId: "m-9" };
    await insertEvents(scratch.db, [closed, resolved]);
    await confirmEvents(scratch.db, ["c-9"], { topicId: "0.0.5", consensusTimestamp: "10.1", sequenceNumber: 4 });
    await confirmEvents(scratch.db, ["r-9"], { topicId: "0.0.5", consensusTimestamp: "11.2", sequenceNumber: 5 });
    expect(await decidingConsensus(scratch.db, { id: "m-9" })).toBe("11.2");
    expect(await decidingConsensus(scratch.db, { id: "m-9", cancelled: true })).toBe("10.1");
  });

  it("accepts an empty batch", async () => {
    await insertEvents(scratch.db, []);
    expect(await readEvents(scratch.db)).toEqual([]);
  });
});

async function head() {
  const found = await oldestPending(scratch.db);
  if (!found) throw new Error("the queue is empty");
  return found;
}

describe("outbound queue", () => {
  it("hands out the oldest unfinished job", async () => {
    await enqueue(scratch.db, [job("a"), job("b")]);
    const first = await head();
    expect(first).toMatchObject({ body: "a", attempts: 0 });
    await markDone(scratch.db, first.id, "tx-1");
    expect(await oldestPending(scratch.db)).toMatchObject({ body: "b" });
    expect(await pendingCount(scratch.db)).toBe(1);
  });

  it("keeps a failed job at the head and says when to try again", async () => {
    await enqueue(scratch.db, [job("a"), job("b")]);
    await markFailed(scratch.db, await head(), "boom", 1000);
    const again = await oldestPending(scratch.db);
    expect(again).toMatchObject({ body: "a", attempts: 1, lastError: "boom" });
    expect(again?.nextAttemptAt.getTime()).toBe(1000 + backoffMs(1));
  });

  it("backs off further each time, up to a minute", () => {
    expect([1, 2, 3].map(backoffMs)).toEqual([1000, 2000, 4000]);
    expect(backoffMs(40)).toBe(60_000);
  });
});

describe("proof links", () => {
  it("keeps one row per link", async () => {
    const link = { feature: "market_opened", network: "hedera-testnet", ref: "1.2", url: "https://example.test/1.2" };
    await addProofLink(scratch.db, link);
    await addProofLink(scratch.db, link);
    expect(await listProofLinks(scratch.db)).toMatchObject([link]);
  });
});

describe("saved state", () => {
  it("keeps the latest value per key", async () => {
    expect(await loadState(scratch.db, "town")).toBeUndefined();
    await saveState(scratch.db, "town", { tick: 1 });
    await saveState(scratch.db, "town", { tick: 2 });
    expect(await loadState(scratch.db, "town")).toEqual({ tick: 2 });
  });
});

describe("receipts", () => {
  const draft = {
    questionId: "q-1",
    residentId: "dev",
    question: "Are you staying?",
    mode: "lie" as const,
    answer: "Of course.",
    salt: "a".repeat(32),
    commitment: "b".repeat(64),
    asset: "0.0.429274",
    amount: "100000",
    askedDay: 1,
  };

  it("keeps the answer and salt, then notes consensus and payment", async () => {
    await insertReceipt(scratch.db, draft);
    await receiptConfirmed(scratch.db, "q-1", { topicId: "0.0.2", consensusTimestamp: "5.1", sequenceNumber: 3 });
    await settleReceipt(scratch.db, "q-1", { payer: "0.0.9", paymentTransaction: "tx", counted: true });
    expect(await findReceipt(scratch.db, "q-1")).toMatchObject({ ...draft, consensusTimestamp: "5.1", payer: "0.0.9", counted: true });
    expect((await findReceipt(scratch.db, "q-1"))?.settledAt).toBeInstanceOf(Date);
  });

  it("judges tips, lists the ones owed a refund once, and keeps each tipster's record", async () => {
    const tip = (questionId: string, residentId = "dev") => ({ ...draft, questionId, residentId, marketId: "m-1", call: "yes" as const });
    for (const t of [tip("t-1"), tip("t-2"), tip("t-3"), tip("t-4", "priya"), tip("t-5")]) await insertReceipt(scratch.db, t);
    for (const id of ["t-1", "t-2", "t-3", "t-4"]) await settleReceipt(scratch.db, id, { payer: "0.0.9", paymentTransaction: id, counted: true });
    await judgeTips(scratch.db, [
      { questionId: "t-1", verdict: "right" },
      { questionId: "t-2", verdict: "wrong" },
      { questionId: "t-3", verdict: "void" },
      { questionId: "t-4", verdict: "wrong" },
      { questionId: "t-5", verdict: "wrong" },
    ]);
    expect((await tipsToRefund(scratch.db)).map((t) => t.questionId)).toEqual(["t-2", "t-3", "t-4"]);
    await markRefunded(scratch.db, "t-2", "0.0.5@1.1");
    expect((await tipsToRefund(scratch.db)).map((t) => t.questionId)).toEqual(["t-3", "t-4"]);
    expect(await tipRecords(scratch.db)).toEqual({
      dev: { sold: 3, right: 1, wrong: 1, refunded: 1 },
      priya: { sold: 1, right: 0, wrong: 1, refunded: 0 },
    });
  });

  it("counts only the answers that were paid for", async () => {
    await insertReceipt(scratch.db, draft);
    await insertReceipt(scratch.db, { ...draft, questionId: "q-2" });
    expect(await settledCount(scratch.db, "dev")).toBe(0);
    await settleReceipt(scratch.db, "q-2", { payer: "0.0.9", paymentTransaction: "tx", counted: false });
    expect(await settledCount(scratch.db, "dev")).toBe(1);
    expect(await settledCount(scratch.db, "mara")).toBe(0);
  });
});

describe("leases", () => {
  it("lets one holder at a time have the name", async () => {
    expect(await acquireLease(scratch.db, "town", "a", 60_000)).toBe(true);
    expect(await acquireLease(scratch.db, "town", "b", 60_000)).toBe(false);
    expect(await acquireLease(scratch.db, "town", "a", 60_000)).toBe(true);
  });

  it("passes on when released or expired", async () => {
    await acquireLease(scratch.db, "town", "a", 60_000);
    await releaseLease(scratch.db, "town", "b");
    expect(await acquireLease(scratch.db, "town", "b", 60_000)).toBe(false);
    await releaseLease(scratch.db, "town", "a");
    expect(await acquireLease(scratch.db, "town", "b", 1)).toBe(true);
    await new Promise((done) => setTimeout(done, 20));
    expect(await acquireLease(scratch.db, "town", "c", 60_000)).toBe(true);
  });
});

describe("reveals", () => {
  const draft = {
    questionId: "q-1",
    residentId: "dev",
    question: "Staying?",
    mode: "lie" as const,
    answer: "Of course.",
    salt: "a".repeat(32),
    commitment: "b".repeat(64),
    asset: "0.0.429274",
    amount: "100000",
    askedDay: 1,
  };
  const paid = { payer: "0.0.9", paymentTransaction: "tx", counted: true };

  it("lists paid answers about these residents that are still sealed", async () => {
    for (const [questionId, residentId] of [["q-1", "dev"], ["q-2", "dev"], ["q-3", "juno"]] as const) {
      await insertReceipt(scratch.db, { ...draft, questionId, residentId });
    }
    await settleReceipt(scratch.db, "q-1", paid);
    await settleReceipt(scratch.db, "q-3", paid);
    expect((await unrevealedReceipts(scratch.db, ["dev", "mara"])).map((r) => r.questionId)).toEqual(["q-1"]);
    expect((await unrevealedReceipts(scratch.db)).map((r) => r.questionId)).toEqual(["q-1", "q-3"]);
    expect(await revealedAnswers(scratch.db)).toEqual([]);
    await markRevealed(scratch.db, ["q-1"]);
    expect(await revealedAnswers(scratch.db)).toEqual([{ residentId: "dev", mode: "lie" }]);
    expect(await unrevealedReceipts(scratch.db, ["dev"])).toEqual([]);
    expect(await unrevealedReceipts(scratch.db, [])).toEqual([]);
  });
});

describe("recent events", () => {
  it("returns the latest of the wanted kinds, oldest first", async () => {
    await insertEvents(scratch.db, [
      event("e-1"),
      { id: "e-2", tick: 1, day: 1, minute: 370, type: "market_closed", marketId: "m-1" },
      event("e-3"),
      event("e-4"),
    ]);
    expect((await recentEvents(scratch.db, ["rent_paid"], 2)).map((e) => e.id)).toEqual(["e-3", "e-4"]);
  });
});

describe("ledger", () => {
  const entry = {
    agent: "juno",
    kind: "revenue" as const,
    item: "answer_sale" as const,
    asset: "0.0.429274",
    amount: "150000",
    counterparty: "0.0.9",
    ref: "tx-1",
    counted: true,
  };

  it("keeps each movement once, in order", async () => {
    expect(await insertLedger(scratch.db, entry)).toBe(true);
    expect(await insertLedger(scratch.db, entry)).toBe(false);
    expect(await insertLedger(scratch.db, { ...entry, kind: "cost", item: "receipt_fee", ref: "tx-2" })).toBe(true);
    expect(await insertLedger(scratch.db, { ...entry, agent: "other", ref: "tx-3" })).toBe(true);
    expect((await readLedger(scratch.db, "juno")).map((e) => e.ref)).toEqual(["tx-1", "tx-2"]);
  });
});

describe("guests and gifts", () => {
  const address = "0xAbCdEf0000000000000000000000000000000001";

  it("keeps one guest per wallet, by lowercase address, and counts them per network address", async () => {
    await insertGuest(scratch.db, { address, name: "Guest abcd", ip: "1.2.3.4" });
    await insertGuest(scratch.db, { address, name: "Other", ip: "1.2.3.4" });
    await renameGuest(scratch.db, address, "Sid");
    expect(await findGuest(scratch.db, address.toLowerCase())).toMatchObject({ name: "Sid", ip: "1.2.3.4" });
    expect(await guestsFromIp(scratch.db, "1.2.3.4", new Date(Date.now() - 60_000))).toBe(1);
    expect(await guestsFromIp(scratch.db, "5.6.7.8", new Date(0))).toBe(0);
    const later = new Date(Date.now() + 1000);
    await touchClaim(scratch.db, address, later);
    expect((await findGuest(scratch.db, address))?.lastClaimAt.getTime()).toBe(later.getTime());
  });

  it("adds up what each owner was given, per asset", async () => {
    expect(await hasGifts(scratch.db)).toBe(false);
    await addGift(scratch.db, { owner: address, asset: "odd", amount: 100n });
    await addGift(scratch.db, { owner: address.toLowerCase(), asset: "odd", amount: 50n });
    await addGift(scratch.db, { owner: address, asset: "m-1", amount: 20n });
    const totals = await giftTotals(scratch.db);
    expect(totals.get(address.toLowerCase())).toEqual(new Map([["odd", 150n], ["m-1", 20n]]));
    expect(await hasGifts(scratch.db)).toBe(true);
  });
});
