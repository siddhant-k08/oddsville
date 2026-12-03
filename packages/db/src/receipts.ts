import { and, asc, count, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import type { Db } from "./client";
import type { Consensus } from "./events";
import { receipts } from "./schema";

export type Receipt = typeof receipts.$inferSelect;
export type NewReceipt = Pick<
  Receipt,
  "questionId" | "residentId" | "question" | "mode" | "answer" | "salt" | "commitment" | "asset" | "amount" | "askedDay"
>;
export type Settlement = { payer: string; paymentTransaction: string; counted: boolean };

export async function insertReceipt(db: Db, receipt: NewReceipt): Promise<void> {
  await db.insert(receipts).values(receipt);
}

export async function receiptConfirmed(db: Db, questionId: string, consensus: Consensus): Promise<void> {
  await db.update(receipts).set(consensus).where(eq(receipts.questionId, questionId));
}

export async function settleReceipt(db: Db, questionId: string, settlement: Settlement): Promise<void> {
  await db
    .update(receipts)
    .set({ ...settlement, settledAt: new Date() })
    .where(eq(receipts.questionId, questionId));
}

export async function findReceipt(db: Db, questionId: string): Promise<Receipt | undefined> {
  const [receipt] = await db.select().from(receipts).where(eq(receipts.questionId, questionId));
  return receipt;
}

/** Paid questions this resident has answered and been paid for. */
export async function settledCount(db: Db, residentId: string): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(receipts)
    .where(and(eq(receipts.residentId, residentId), isNotNull(receipts.settledAt)));
  return row?.total ?? 0;
}

/** Paid-for answers that have not been opened yet, optionally only those about some residents. */
export async function unrevealedReceipts(db: Db, residentIds?: string[]): Promise<Receipt[]> {
  if (residentIds?.length === 0) return [];
  const about = residentIds ? inArray(receipts.residentId, residentIds) : undefined;
  return db
    .select()
    .from(receipts)
    .where(and(about, isNotNull(receipts.settledAt), isNull(receipts.revealedAt)))
    .orderBy(asc(receipts.createdAt));
}

/** How each answer that is now public was given. */
export const revealedAnswers = (db: Db) =>
  db
    .select({ residentId: receipts.residentId, mode: receipts.mode })
    .from(receipts)
    .where(isNotNull(receipts.revealedAt))
    .orderBy(asc(receipts.createdAt));

export async function markRevealed(db: Db, questionIds: string[]): Promise<void> {
  if (questionIds.length === 0) return;
  await db.update(receipts).set({ revealedAt: new Date() }).where(inArray(receipts.questionId, questionIds));
}
