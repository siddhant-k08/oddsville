import { and, asc, count, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import type { Db } from "./client";
import type { Consensus } from "./events";
import { receipts } from "./schema";

export type Receipt = typeof receipts.$inferSelect;
export type NewReceipt = Pick<
  Receipt,
  "questionId" | "residentId" | "question" | "mode" | "answer" | "salt" | "commitment" | "asset" | "amount" | "askedDay"
> &
  Partial<Pick<Receipt, "marketId" | "call" | "guestAddress">>;
export type Verdict = NonNullable<Receipt["verdict"]>;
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

/** Code's check of each tip whose market has settled. */
export async function judgeTips(db: Db, verdicts: { questionId: string; verdict: Verdict }[]): Promise<void> {
  for (const { questionId, verdict } of verdicts) {
    await db.update(receipts).set({ verdict }).where(eq(receipts.questionId, questionId));
  }
}

/** Paid-for tips that were wrong or whose market was called off, not refunded yet. */
export const tipsToRefund = (db: Db) =>
  db
    .select()
    .from(receipts)
    .where(and(isNotNull(receipts.settledAt), inArray(receipts.verdict, ["wrong", "void"]), isNull(receipts.refundedAt)))
    .orderBy(asc(receipts.createdAt));

export async function markRefunded(db: Db, questionId: string, refundRef: string): Promise<void> {
  await db.update(receipts).set({ refundRef, refundedAt: new Date() }).where(eq(receipts.questionId, questionId));
}

export type TipRecord = { sold: number; right: number; wrong: number; refunded: number };

/** Each resident's record as a tipster: paid-for tips sold, and how those already judged came out. */
export async function tipRecords(db: Db): Promise<Record<string, TipRecord>> {
  const rows = await db
    .select({ residentId: receipts.residentId, verdict: receipts.verdict, refundedAt: receipts.refundedAt })
    .from(receipts)
    .where(and(isNotNull(receipts.marketId), isNotNull(receipts.settledAt)));
  const out: Record<string, TipRecord> = {};
  for (const row of rows) {
    const record = (out[row.residentId] ??= { sold: 0, right: 0, wrong: 0, refunded: 0 });
    record.sold += 1;
    if (row.verdict === "right") record.right += 1;
    if (row.verdict === "wrong") record.wrong += 1;
    if (row.refundedAt) record.refunded += 1;
  }
  return out;
}

/** Tips a visitor bought in the web app and paid for. */
export async function tipsBoughtBy(db: Db, guestAddress: string): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(receipts)
    .where(and(eq(receipts.guestAddress, guestAddress), isNotNull(receipts.settledAt)));
  return row?.total ?? 0;
}

/** Paid answers and tips whose seal is open, newest first. */
export const revealedReceipts = (db: Db, limit = 60) =>
  db.select().from(receipts).where(isNotNull(receipts.revealedAt)).orderBy(desc(receipts.revealedAt)).limit(limit);
