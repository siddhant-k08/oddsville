import { WorldEvent, type WorldEventType } from "@oddsville/shared";
import { and, asc, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import type { Db } from "./client";
import { events } from "./schema";

export type Consensus = { topicId: string; consensusTimestamp: string; sequenceNumber: number };

export async function insertEvents(db: Db, batch: WorldEvent[]): Promise<void> {
  if (batch.length === 0) return;
  await db.insert(events).values(
    batch.map((event) => ({
      id: event.id,
      type: event.type,
      tick: event.tick,
      day: event.day,
      minute: event.minute,
      payload: event,
    })),
  );
}

export async function confirmEvents(db: Db, ids: string[], consensus: Consensus): Promise<void> {
  if (ids.length === 0) return;
  await db.update(events).set(consensus).where(inArray(events.id, ids));
}

const toStored = (row: typeof events.$inferSelect) => ({
  event: WorldEvent.parse(row.payload),
  topicId: row.topicId,
  consensusTimestamp: row.consensusTimestamp,
  sequenceNumber: row.sequenceNumber,
});

export async function readEvents(db: Db) {
  const rows = await db.select().from(events).orderBy(asc(events.position));
  return rows.map(toStored);
}

/** The latest events Hedera has confirmed, newest first. */
export async function recentConfirmed(db: Db, limit: number) {
  const rows = await db
    .select()
    .from(events)
    .where(isNotNull(events.consensusTimestamp))
    .orderBy(desc(events.position))
    .limit(limit);
  return rows.map(toStored);
}

/** The latest events of the given kinds, oldest first. */
export async function recentEvents(db: Db, types: WorldEventType[], limit: number) {
  const rows = await db.select().from(events).where(inArray(events.type, types)).orderBy(desc(events.position)).limit(limit);
  return rows.reverse().map((row) => WorldEvent.parse(row.payload));
}

export async function hasEvents(db: Db): Promise<boolean> {
  const rows = await db.select({ position: events.position }).from(events).limit(1);
  return rows.length > 0;
}

async function marketConsensus(db: Db, type: "market_closed" | "market_resolved", marketId: string): Promise<string | undefined> {
  const rows = await db
    .select()
    .from(events)
    .where(and(eq(events.type, type), isNotNull(events.consensusTimestamp), sql`${events.payload}->>'marketId' = ${marketId}`))
    .limit(1);
  return rows[0]?.consensusTimestamp ?? undefined;
}

/** When Hedera confirmed that a market closed, if it has. */
export const closingConsensus = (db: Db, marketId: string) => marketConsensus(db, "market_closed", marketId);

/** When Hedera confirmed a market's result: its resolution, or for a called-off market, its closing. */
export const decidingConsensus = (db: Db, market: { id: string; cancelled?: boolean | undefined }) =>
  marketConsensus(db, market.cancelled ? "market_closed" : "market_resolved", market.id);
