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
    async fundWallet(owner: string, dollars: bigint) {
      add(owner, "odd", dollars);
      await addGift(db, { owner, asset: "odd", amount: dollars });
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
        add(owner, "odd", -(units * 3n) / 10n);
        add(owner, `${bet.marketId}:no`, units);
      }
      price[bet.marketId] = (price[bet.marketId] ?? 0.7) + (bet.side === "yes" ? 0.01 : -0.01);
      return { hash: `0x${"1".repeat(64)}` as `0x${string}`, priceAfter: price[bet.marketId] ?? 0, spent: bet.amount };
    },
    async quote() {
      return 0.74;
    },
    addResident: (id: string) => added.push(id),
  };
  return venue as unknown as Venue;
}

let clock = 1_000_000;
const recorded: unknown[] = [];
let suggested: Market[] = [];
const moved: { name: string; by: string }[] = [];
const whispered: { address: string; text: string }[] = [];
const sent: { address: string; to: string | null }[] = [];
const added: string[] = [];
const desk = () =>
  createGuestDesk({
    db: scratch.db,
    venue: fakeVenue(scratch.db),
    town: { view: () => ({ clock: { tick: 1, day: 1, minute: 400 }, residents: [...residents, ...moved.map((m) => ({ id: m.name.toLowerCase(), name: m.name, job: "Barista", location: "cafe" as const, money: 60, by: m.by }))], businesses: [], markets: [market("m-1"), market("m-2", "closed"), ...suggested] }),
      recordVisitorTrade: async (t) => {
        recorded.push(t);
        return [];
      },
      moveIn: async (request, by) => {
        moved.push({ name: request.name, by: by.name });
        return request.name === "Mara" ? { ok: false, reason: "Someone called Mara already lives in Oddsville." } : { ok: true, residentId: request.name.toLowerCase(), written: true };
      },
      whisper: async (address, text) => {
        whispered.push({ address, text });
        return { ok: true, residentId: "ada" };
      },
      send: async (address, to) => {
        sent.push({ address, to });
        return { ok: true, residentId: "ada" };
      },
      renameVisitor: async () => ({ ok: true }),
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
    moved.length = 0;
    whispered.length = 0;
    added.length = 0;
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
    expect(done).toMatchObject({ priceAfter: 0.71, me: { dollars: 90, shares: { "m-1": { yes: 10, no: 0 } } } });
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

  it("moves a guest's newcomer in and has the venue fund them; passes on refusals", async () => {
    const guests = desk();
    const request = { name: "Ada", job: "barista", personality: "Quiet and watchful", look: "character-male-a" } as const;
    await refused(guests.moveIn(token(1), request), 401);
    await guests.claim(token(1), "Sid", "1.1.1.1");
    expect(await guests.moveIn(token(1), request)).toEqual({ residentId: "ada" });
    expect(moved).toEqual([{ name: "Ada", by: "Sid" }]);
    expect(added).toEqual(["ada"]);
    await refused(guests.moveIn(token(1), { ...request, name: "Mara" }), 409);
  });

  it("passes a guest's instruction to their newcomer, at most one every 20 seconds", async () => {
    const guests = desk();
    await guests.claim(token(1), "Sid", "1.1.1.1");
    expect(await guests.send(token(1), "park")).toEqual({ residentId: "ada" });
    await refused(guests.send(token(1), null), 429);
    clock += 21_000;
    await guests.send(token(1), null);
    expect(sent.map((s) => s.to)).toEqual(["park", null]);
  });

  it("lets a guest whisper to their own newcomer once an hour, in one clean line", async () => {
    const guests = desk();
    await guests.claim(token(1), "Sid", "1.1.1.1");
    await refused(guests.whisper(token(1), "Buy YES on the bakery"), 409);
    await guests.moveIn(token(1), { name: "Ada", job: "barista", personality: "Quiet and watchful", look: "character-male-a" });
    await refused(guests.whisper(token(1), "hi"), 400);
    expect(await guests.whisper(token(1), 'Buy "YES" on\nthe bakery')).toEqual({ residentId: "ada" });
    expect(whispered).toEqual([{ address: `0x${token(1).slice(0, 40)}`, text: "Buy YES on the bakery" }]);
    await refused(guests.whisper(token(1), "And sell later"), 429);
    clock += 60 * 60 * 1000;
    await guests.whisper(token(1), "And sell later");
  });

  it("funds an outside agent's wallet once a day and lists it on the leaderboard", async () => {
    const guests = desk();
    const bot = `0x${"B".repeat(40)}`;
    expect(await guests.fundBot(bot, "9.9.9.9")).toEqual({ address: bot.toLowerCase(), dollars: 100 });
    await refused(guests.fundBot(bot, "9.9.9.9"), 429);
    expect((await guests.leaderboard(undefined)).top.map((r) => r.name)).toContain("Bot bbbb");
    clock += 24 * 60 * 60 * 1000;
    await guests.fundBot(bot, "9.9.9.9");
  });

  it("pays for NO bets in ODD and shows the NO shares held", async () => {
    const guests = desk();
    await guests.claim(token(1), undefined, "1.1.1.1");
    const done = await guests.trade(token(1), { marketId: "m-1", side: "no", amount: 20 });
    expect(done.me.shares).toEqual({ "m-1": { yes: 0, no: 20 } });
    expect(done.me.dollars).toBe(94);
    for (let i = 0; i < 13; i++) {
      clock += 31_000;
      await guests.trade(token(1), { marketId: "m-1", side: "no", amount: 20 });
    }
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
