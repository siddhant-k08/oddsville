import { asc, eq } from "drizzle-orm";
import type { Db } from "./client";
import { ledger } from "./schema";

export type Movement = Pick<
  typeof ledger.$inferSelect,
  "agent" | "kind" | "item" | "asset" | "amount" | "counterparty" | "ref" | "counted"
>;

/** Records a movement once. Returns false if it was already on the books. */
export async function insertLedger(db: Db, movement: Movement): Promise<boolean> {
  const rows = await db.insert(ledger).values(movement).onConflictDoNothing().returning({ id: ledger.id });
  return rows.length === 1;
}

export const readLedger = (db: Db, agent: string) =>
  db.select().from(ledger).where(eq(ledger.agent, agent)).orderBy(asc(ledger.id));
