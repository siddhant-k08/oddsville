import { WorldEvent } from "@oddsville/shared";
import { asc, inArray } from "drizzle-orm";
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

export async function readEvents(db: Db) {
  const rows = await db.select().from(events).orderBy(asc(events.position));
  return rows.map((row) => ({
    event: WorldEvent.parse(row.payload),
    topicId: row.topicId,
    consensusTimestamp: row.consensusTimestamp,
    sequenceNumber: row.sequenceNumber,
  }));
}
