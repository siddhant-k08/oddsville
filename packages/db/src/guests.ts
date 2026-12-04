import { and, eq, gt, sql } from "drizzle-orm";
import type { Db } from "./client";
import { gifts, guests } from "./schema";

export type Guest = typeof guests.$inferSelect;

export async function findGuest(db: Db, address: string): Promise<Guest | undefined> {
  const rows = await db.select().from(guests).where(eq(guests.address, address.toLowerCase())).limit(1);
  return rows[0];
}

export async function insertGuest(db: Db, guest: { address: string; name: string; ip: string }): Promise<void> {
  await db.insert(guests).values({ ...guest, address: guest.address.toLowerCase() }).onConflictDoNothing();
}

export async function renameGuest(db: Db, address: string, name: string): Promise<void> {
  await db.update(guests).set({ name }).where(eq(guests.address, address.toLowerCase()));
}

export async function touchClaim(db: Db, address: string, at = new Date()): Promise<void> {
  await db.update(guests).set({ lastClaimAt: at }).where(eq(guests.address, address.toLowerCase()));
}

/** How many guest wallets one network address opened since a moment. */
export async function guestsFromIp(db: Db, ip: string, since: Date): Promise<number> {
  const rows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(guests)
    .where(and(eq(guests.ip, ip), gt(guests.createdAt, since)));
  return rows[0]?.count ?? 0;
}

export const listGuests = (db: Db) => db.select().from(guests);

export async function addGift(db: Db, gift: { owner: string; asset: string; amount: bigint }): Promise<void> {
  await db.insert(gifts).values({ owner: gift.owner.toLowerCase(), asset: gift.asset, amount: gift.amount.toString() });
}

/** Everything given, by owner and asset. */
export async function giftTotals(db: Db): Promise<Map<string, Map<string, bigint>>> {
  const rows = await db.select().from(gifts);
  const totals = new Map<string, Map<string, bigint>>();
  for (const row of rows) {
    const owner = totals.get(row.owner) ?? new Map<string, bigint>();
    owner.set(row.asset, (owner.get(row.asset) ?? 0n) + BigInt(row.amount));
    totals.set(row.owner, owner);
  }
  return totals;
}

export async function hasGifts(db: Db): Promise<boolean> {
  return (await db.select({ id: gifts.id }).from(gifts).limit(1)).length > 0;
}

/** What one owner was given, by asset. */
export async function giftsOf(db: Db, owner: string): Promise<Map<string, bigint>> {
  const rows = await db.select().from(gifts).where(eq(gifts.owner, owner.toLowerCase()));
  const totals = new Map<string, bigint>();
  for (const row of rows) totals.set(row.asset, (totals.get(row.asset) ?? 0n) + BigInt(row.amount));
  return totals;
}
