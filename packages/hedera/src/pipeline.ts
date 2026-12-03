import { addProofLink, confirmEvents, enqueue, insertEvents, markDone, markFailed, oldestPending, type Db } from "@oddsville/db";
import type { WorldEvent } from "@oddsville/shared";
import { packEvents } from "./batch";
import type { TopicIds } from "./config";
import { hashscanTransaction, NETWORK } from "./links";
import type { Submit } from "./submit";

/**
 * Stores events and queues their messages in one transaction, so nothing is logged
 * without being sent. Pass a transaction to commit other state along with them.
 */
export async function recordEvents(db: Db, events: WorldEvent[]): Promise<void> {
  await db.transaction(async (tx) => {
    await insertEvents(tx, events);
    await enqueue(tx, packEvents(events));
  });
}

type Options = {
  db: Db;
  submit: Submit;
  topics: TopicIds;
  now?: () => number;
  /** A send that never answers must not stall the queue for good. */
  submitTimeoutMs?: number;
  onError?: (message: string) => void;
};

export async function answerWithin<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Hedera gave no answer in ${ms} ms`)), ms);
  });
  try {
    return await Promise.race([work, expired]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Sends queued messages oldest first and stops at the first failure, so the log keeps its order.
 * A crash between Hedera accepting a message and the database noting it can send it twice.
 */
export function createDrainer({ db, submit, topics, now = Date.now, submitTimeoutMs = 60_000, onError }: Options) {
  let running: Promise<{ sent: number; failed: boolean }> | undefined;

  async function run() {
    let sent = 0;
    for (;;) {
      const job = await oldestPending(db);
      if (!job || job.nextAttemptAt.getTime() > now()) return { sent, failed: false };
      const topicId = topics[job.topic];
      let result;
      try {
        if (!topicId) throw new Error(`no ${job.topic} topic is configured`);
        result = await answerWithin(submitTimeoutMs, submit(topicId, job.body));
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        onError?.(message);
        await markFailed(db, job, message, now());
        return { sent, failed: true };
      }
      const { transactionId, consensusTimestamp, sequenceNumber } = result;
      await db.transaction(async (tx) => {
        await markDone(tx, job.id, transactionId);
        await confirmEvents(tx, job.eventIds, { topicId, consensusTimestamp, sequenceNumber });
        await addProofLink(tx, {
          feature: job.feature,
          network: NETWORK,
          ref: consensusTimestamp,
          url: hashscanTransaction(consensusTimestamp),
        });
      });
      sent++;
    }
  }

  /** One drain at a time: a call made while one runs gets that run's result. */
  return function drain() {
    running ??= run().finally(() => {
      running = undefined;
    });
    return running;
  };
}
