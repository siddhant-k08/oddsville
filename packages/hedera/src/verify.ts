import { AnswerMode } from "@oddsville/shared";
import { z } from "zod";
import { commitmentOf } from "./receipt";

export type TopicMessage = { consensusTimestamp: string; body: string };

const Receipt = z.object({ type: z.literal("receipt"), questionId: z.string(), residentId: z.string(), commitment: z.string() });
const Reveal = z.object({
  type: z.literal("receipt_revealed"),
  questionId: z.string(),
  residentId: z.string(),
  mode: AnswerMode,
  answer: z.string(),
  salt: z.string(),
});
const Batch = z.object({ events: z.array(z.unknown()) });

const json = (body: string): unknown => {
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
};

/** "seconds.nanos" as one number, so consensus times compare exactly. */
const instant = (timestamp: string): bigint => {
  const [seconds = "0", nanos = ""] = timestamp.split(".");
  return BigInt(seconds) * 1_000_000_000n + BigInt(nanos.padEnd(9, "0"));
};

export type Verdict =
  | { ok: true; residentId: string; mode: AnswerMode; answer: string; committedAt: string; revealedAt: string }
  | { ok: false; reason: string };

/**
 * Checks one paid answer using nothing but the public receipts topic: the commitment reached
 * consensus first, and what was later revealed hashes to exactly that commitment.
 */
export function verifyReceipt(messages: TopicMessage[], questionId: string): Verdict {
  const found = <T extends { questionId: string }>(schema: z.ZodType<T>, unpack: (body: unknown) => unknown[]) => {
    for (const message of messages) {
      for (const item of unpack(json(message.body))) {
        const parsed = schema.safeParse(item);
        if (parsed.success && parsed.data.questionId === questionId) return { ...parsed.data, at: message.consensusTimestamp };
      }
    }
    return undefined;
  };
  const receipt = found(Receipt, (body) => [body]);
  if (!receipt) return { ok: false, reason: "no receipt for this question on the topic" };
  const reveal = found(Reveal, (body) => Batch.safeParse(body).data?.events ?? []);
  if (!reveal) return { ok: false, reason: "the answer is not revealed yet" };
  if (instant(receipt.at) >= instant(reveal.at)) return { ok: false, reason: "the receipt was written after the reveal" };

  const { residentId, mode, answer, salt } = reveal;
  if (commitmentOf({ questionId, mode, answer, salt }) !== receipt.commitment || residentId !== receipt.residentId) {
    return { ok: false, reason: "the revealed answer does not match the receipt" };
  }
  return { ok: true, residentId, mode, answer, committedAt: receipt.at, revealedAt: reveal.at };
}

export type MirrorMessage = {
  consensus_timestamp: string;
  message: string;
  chunk_info?: { initial_transaction_id: { transaction_valid_start: string }; number: number; total: number } | null;
};

/** Puts long messages, which Hedera splits into chunks, back together. */
export function readMirror(messages: MirrorMessage[]): TopicMessage[] {
  const whole = new Map<string, { consensusTimestamp: string; parts: Buffer[] }>();
  for (const { consensus_timestamp, message, chunk_info } of messages) {
    const chunked = chunk_info && chunk_info.total > 1;
    const key = chunked ? chunk_info.initial_transaction_id.transaction_valid_start : consensus_timestamp;
    const entry = whole.get(key) ?? { consensusTimestamp: consensus_timestamp, parts: [] };
    entry.parts[chunked ? chunk_info.number - 1 : 0] = Buffer.from(message, "base64");
    whole.set(key, entry);
  }
  return [...whole.values()].map(({ consensusTimestamp, parts }) => ({
    consensusTimestamp,
    body: Buffer.concat(parts).toString("utf8"),
  }));
}
