import { addGift, type Db } from "@oddsville/db";
import { createScratchDb, type ScratchDb } from "@oddsville/db/testing";
import type { Market, PublicResident } from "@oddsville/shared";
import type { Venue } from "@oddsville/uniswap";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createGuestDesk, Refusal } from "./desk";

const UNIT = 10n ** 18n;
let scratch: ScratchDb;
beforeAll(async () => {
  scratch = await createScratchDb();
});
afterAll(async () => {
  await scratch.drop();
});

const market = (id: string, status: Market["status"] = "open"): Market => ({
  id,
  status,
  question: "Will Mara's bakery open by Day 3?",
  headline: "Bakery watch",
  subjects: ["mara"],
  closeDay: 3,
  openingProbability: 0.7,
  condition: { kind: "business_open", residentId: "mara", day: 3 },
});
const residents: PublicResident[] = [{ id: "mara", name: "Mara", job: "Baker", location: "bakery", money: 90 }];

/** A venue that keeps balances in memory and moves the price a point per bet. */
function fakeVenue(db: Db) {
  const balances = new Map<string, Map<string, bigint>>();
  const price: Record<string, number> = { "m-1": 0.7 };
  const addressOf = (token: string) => `0x${token.slice(0, 40)}` as `0x${string}`;
  const add = (owner: string, asset: string, amount: bigint) => {
    const held = balances.get(owner.toLowerCase()) ?? new Map<string, bigint>();
    held.set(asset, (held.get(asset) ?? 0n) + amount);
    balances.set(owner.toLowerCase(), held);
  };
  const venue = {
    guestAddress: addressOf,
    guestKey: (token: string) => `0x${token}`,
    residentAddress: () => "0x00000000000000000000000000000000000000aa",
    prices: () => ({ ...price }),
    pools: () => ({ "m-1": { liquidity: true }, "m-2": { liquidity: true } }),
    async fundGuest(token: string, dollars: bigint) {
      add(addressOf(token), "odd", dollars);
      await addGift(db, { owner: addressOf(token), asset: "odd", amount: dollars });
    },
    async giveYes(token: string, marketId: string) {
      add(addressOf(token), marketId, 20n * UNIT);
      await addGift(db, { owner: addressOf(token), asset: marketId, amount: 20n * UNIT });
    },
    async holdings(owners: string[]) {
      return new Map(owners.map((o) => [o.toLowerCase(), new Map(balances.get(o.toLowerCase()) ?? [])]));
    },
    async tradeAsGuest(token: string, bet: { marketId: string; side: "yes" | "no"; amount: number }) {
      const owner = addressOf(token);
      const units = BigInt(bet.amount) * UNIT;
      if (bet.side === "yes") {
        add(owner, "odd", -units);
        add(owner, bet.marketId, units);
      } else {
        add(owner, bet.marketId, -units);
        add(owner, "odd", (units * 7n) / 10n);
      }
      price[bet.marketId] = (price[bet.marketId] ?? 0.7) + (bet.side === "yes" ? 0.01 : -0.01);
      return { hash: `0x${"1".repeat(64)}` as `0x${string}`, priceAfter: price[bet.marketId] ?? 0, spent: bet.amount };
    },
    async quote() {
      return 0.74;
    },
  };
  return venue as unknown as Venue;
}

let clock = 1_000_000;
const recorded: unknown[] = [];
let suggested: Market[] = [];
const desk = () =>
  createGuestDesk({
    db: scratch.db,
    venue: fakeVenue(scratch.db),
    town: { view: () => ({ clock: { tick: 1, day: 1, minute: 400 }, residents, businesses: [], markets: [market("m-1"), market("m-2", "closed"), ...suggested] }),
      recordVisitorTrade: async (t) => {
        recorded.push(t);
        return [];
      },
      // The town's own checks are tested in the engine; here a location question opens, a bakery one is refused.
      suggest: async (s, by) => {
        if (s.kind !== "resident_location") return { ok: false, reason: "already open" };
        const opened = { ...market(`m-${3 + suggested.length}`), suggestedBy: by };
        suggested.push(opened);
        return { ok: true, market: opened };
      },
    },
    log: () => {},
    now: () => clock,
  });
const token = (n: number) => n.toString(16).padStart(2, "0").repeat(32);

const refused = async (promise: Promise<unknown>, status: number) => {
  const error = await promise.then(() => undefined, (e: unknown) => e);
  expect(error).toBeInstanceOf(Refusal);
  expect((error as Refusal).status).toBe(status);
};

describe("guest desk", () => {
  beforeEach(async () => {
    await scratch.reset();
    recorded.length = 0;
    suggested = [];
    clock = 1_000_000;
  });

  it("opens a funded guest wallet once, with a default name or a chosen one", async () => {
    const guests = desk();
    expect(await guests.claim(token(1), undefined, "1.1.1.1")).toMatchObject({ name: "Guest 0101", dollars: 100, canClaim: false });
    await refused(guests.claim(token(1), undefined, "1.1.1.1"), 429);
    expect(await guests.claim(token(2), "Sid", "1.1.1.1")).toMatchObject({ name: "Sid" });
    await refused(guests.claim(token(3), "x", "1.1.1.1"), 400);
  });

  it("limits how many wallets one network address opens in a day", async () => {
    const guests = desk();
    for (const n of [1, 2, 3]) await guests.claim(token(n), undefined, "2.2.2.2");
    await refused(guests.claim(token(4), undefined, "2.2.2.2"), 429);
    await guests.claim(token(5), undefined, "3.3.3.3");
  });

  it("takes bets of 5, 10 or 20 on open markets, one every 30 seconds", async () => {
    const guests = desk();
    await refused(guests.trade(token(1), { marketId: "m-1", side: "yes", amount: 5 }), 401);
    await guests.claim(token(1), "Sid", "1.1.1.1");
    await refused(guests.trade(token(1), { marketId: "m-1", side: "yes", amount: 7 }), 400);
    await refused(guests.trade(token(1), { marketId: "m-2", side: "yes", amount: 5 }), 409);
    const done = await guests.trade(token(1), { marketId: "m-1", side: "yes", amount: 10 });
    expect(done).toMatchObject({ priceAfter: 0.71, me: { dollars: 90, shares: { "m-1": 10 } } });
    expect(recorded).toMatchObject([{ visitor: "Sid", marketId: "m-1", side: "yes", amount: 10 }]);
    await refused(guests.trade(token(1), { marketId: "m-1", side: "yes", amount: 5 }), 429);
  });

  it("takes one market suggestion a day from each guest, and passes on the town's refusals", async () => {
    const guests = desk();
    const where = { kind: "resident_location", residentId: "mara", location: "city", closeDay: 2 } as const;
    await refused(guests.suggest(token(1), where), 401);
    await guests.claim(token(1), "Sid", "1.1.1.1");
    await refused(guests.suggest(token(1), { kind: "business_open", residentId: "mara", closeDay: 2 }), 409);
    const { market: opened } = await guests.suggest(token(1), where);
    expect(opened.suggestedBy).toMatchObject({ name: "Sid", address: `0x${token(1).slice(0, 40)}` });
    await refused(guests.suggest(token(1), where), 429);
    clock += 24 * 60 * 60 * 1000;
    await guests.suggest(token(1), where);
  });

  it("gives YES shares for the first NO bet on a market, and only once", async () => {
    const guests = desk();
    await guests.claim(token(1), undefined, "1.1.1.1");
    await guests.trade(token(1), { marketId: "m-1", side: "no", amount: 20 });
    clock += 31_000;
    await refused(guests.trade(token(1), { marketId: "m-1", side: "no", amount: 20 }), 400);
  });

  it("ranks guests by what trading made them, and shows the asker their own row", async () => {
    const guests = desk();
    await guests.claim(token(1), "Up", "1.1.1.1");
    await guests.claim(token(2), "Flat", "1.1.1.1");
    await guests.trade(token(1), { marketId: "m-1", side: "yes", amount: 20 });
    clock += 31_000;
    const board = await guests.leaderboard(token(2));
    expect(board.top.map((r) => r.name)).toEqual(["Flat", "Mara", "Up"]);
    expect(board.you).toMatchObject({ name: "Flat", you: true });
    expect(board.top.find((r) => r.name === "Up")?.profit).toBeCloseTo(-5.8);
  });

  it("lets a guest top up once a day when nearly empty", async () => {
    const guests = desk();
    await guests.claim(token(1), undefined, "1.1.1.1");
    for (const amount of [20, 20, 20, 20, 10]) {
      await guests.trade(token(1), { marketId: "m-1", side: "yes", amount });
      clock += 31_000;
    }
    await refused(guests.claim(token(1), undefined, "1.1.1.1"), 429);
    clock += 24 * 60 * 60 * 1000;
    expect(await guests.claim(token(1), undefined, "1.1.1.1")).toMatchObject({ dollars: 110 });
  });
});
