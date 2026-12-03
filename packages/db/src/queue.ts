import { asc, count, eq, isNull } from "drizzle-orm";
import type { Db } from "./client";
import { outboundQueue } from "./schema";

const MAX_BACKOFF_MS = 60_000;

export const backoffMs = (attempts: number): number => Math.min(MAX_BACKOFF_MS, 1000 * 2 ** (attempts - 1));

export type Job = typeof outboundQueue.$inferSelect;
export type NewJob = Pick<Job, "topic" | "body" | "eventIds" | "feature">;

export async function enqueue(db: Db, jobs: NewJob[]): Promise<void> {
  if (jobs.length > 0) await db.insert(outboundQueue).values(jobs);
}

export async function oldestPending(db: Db): Promise<Job | undefined> {
  const [job] = await db
    .select()
    .from(outboundQueue)
    .where(isNull(outboundQueue.doneAt))
    .orderBy(asc(outboundQueue.id))
    .limit(1);
  return job;
}

export async function pendingCount(db: Db): Promise<number> {
  const [row] = await db.select({ total: count() }).from(outboundQueue).where(isNull(outboundQueue.doneAt));
  return row?.total ?? 0;
}

export async function markDone(db: Db, id: number, transactionId: string): Promise<void> {
  await db.update(outboundQueue).set({ doneAt: new Date(), transactionId }).where(eq(outboundQueue.id, id));
}

export async function markFailed(db: Db, job: Job, error: string, now: number): Promise<void> {
  const attempts = job.attempts + 1;
  await db
    .update(outboundQueue)
    .set({ attempts, lastError: error.slice(0, 500), nextAttemptAt: new Date(now + backoffMs(attempts)) })
    .where(eq(outboundQueue.id, job.id));
}
