import type { AnswerMode } from "@oddsville/shared";
import { createHash, randomBytes } from "node:crypto";

export const sha256 = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");
export const makeSalt = (): string => randomBytes(16).toString("hex");

/**
 * What goes on chain before an answer is returned. It covers the mode as well as the words,
 * so whether an answer was a lie cannot be changed after the fact.
 */
export function commitmentOf(parts: { questionId: string; mode: AnswerMode; answer: string; salt: string }): string {
  const { questionId, mode, answer, salt } = parts;
  return sha256(`oddsville-receipt-v1|${questionId}|${mode}|${answer}|${salt}`);
}

/** The receipts-topic message. The question and answer themselves never go on chain here. */
export function receiptMessage(receipt: { questionId: string; residentId: string; commitment: string; question: string }): string {
  const { questionId, residentId, commitment, question } = receipt;
  return JSON.stringify({ v: 1, type: "receipt", questionId, residentId, commitment, questionHash: sha256(question) });
}
