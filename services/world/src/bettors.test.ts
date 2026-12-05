import { addGift, insertEvents, insertGuest } from "@oddsville/db";
import { createScratchDb, type ScratchDb } from "@oddsville/db/testing";
import type { Market, WorldEvent } from "@oddsville/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createBettors } from "./bettors";
import type { Town } from "./town";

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

const addressOf = (token: string) => `0x${token.slice(0, 40)}` as `0x${string}`;
const token = "a".repeat(64);
const market = (id: string, outcome: "yes" | "no"): Market => ({
  id,
  status: "resolved",
  outcome,
  question: "Will it?",
  headline: "h",
  subjects: ["mara"],
  closeDay: 3,
  openingProbability: 0.5,
  condition: { kind: "business_open", residentId: "mara", day: 3 },
});
const bet = (id: string, marketId: string, side: "yes" | "no"): WorldEvent => ({
  id,
  tick: 1,
  day: 1,
  minute: 500,
  type: "visitor_traded",
  visitor: "Sid",
  address: addressOf(token),
  marketId,
  side,
  amount: 5,
  priceAfter: 0.5,
  txRef: "0x1",
});

async function setUp({ paidOut = true } = {}) {
  await insertGuest(scratch.db, { address: addressOf(token), name: "Sid", ip: "1.1.1.1" });
  await addGift(scratch.db, { owner: addressOf(token), asset: "odd", amount: 1n });
  const named: { label: string; records: Record<string, string> }[] = [];
  const updated: Record<string, string>[] = [];
  let saved: unknown;
  let profit = 4.4;
  const desk = await createBettors({
    db: scratch.db,
    town: { view: () => ({ residents: [{ id: "mara" }], markets: [market("m-1", "yes"), market("m-2", "no")] }) } as unknown as Pick<Town, "view">,
    venue: { guestAddress: addressOf, pools: () => ({ "m-1": { paidOut }, "m-2": { paidOut } }) } as never,
    parent: "oddsville.eth",
    standings: async () => [{ address: addressOf(token), name: "Sid", kind: "visitor", rank: 1, profit, dollars: 104 }],
    ens: {
      name: async (entry, _owner, records, save) => {
        entry.subname = true;
        named.push({ label: entry.label, records });
        await save();
      },
      update: async (_entry, records) => void updated.push(records),
    },
    load: async () => saved,
    save: async (b) => void (saved = structuredClone(b)),
    log: () => {},
  });
  return { desk, named, updated, win: (n: number) => (profit = n) };
}

const settle = () => new Promise((done) => setTimeout(done, 100));

describe("bettor names", () => {
  it("names a winner once, with their profit, wins and tips on record", async () => {
    await insertEvents(scratch.db, [bet("a", "m-1", "yes"), bet("b", "m-2", "yes")]);
    const { desk, named, updated, win } = await setUp();
    expect(await desk.status(token)).toMatchObject({ wins: 1, name: null, left: 20 });
    expect(await desk.claim(token, "Sidney")).toMatchObject({ name: "sidney.oddsville.eth", left: 19 });
    await settle();
    expect(named).toMatchObject([{ label: "sidney", records: { "oddsville.profit": "4", "oddsville.wins": "1", "oddsville.tips-bought": "0" } }]);
    await expect(desk.claim(token, "Other")).rejects.toThrow(/already have/);
    await desk.sync();
    expect(updated).toEqual([]);
    win(12);
    await desk.sync();
    expect(updated).toMatchObject([{ "oddsville.profit": "12" }]);
  });

  it("refuses losers, unpaid markets and taken names", async () => {
    await insertEvents(scratch.db, [bet("b", "m-2", "yes")]);
    await expect((await setUp()).desk.claim(token, "Sidney")).rejects.toThrow(/go to winners/);
    await scratch.reset();
    await insertEvents(scratch.db, [bet("a", "m-1", "yes")]);
    await expect((await setUp({ paidOut: false })).desk.claim(token, "Sidney")).rejects.toThrow(/go to winners/);
    await scratch.reset();
    await insertEvents(scratch.db, [bet("a", "m-1", "yes")]);
    await expect((await setUp()).desk.claim(token, "Mara")).rejects.toThrow(/taken/);
  });
});
