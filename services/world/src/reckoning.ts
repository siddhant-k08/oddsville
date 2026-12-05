import { revealedReceipts, tipRecords, type Db } from "@oddsville/db";
import { commitmentOf, hashscanTransaction } from "@oddsville/hedera";
import type { Market } from "@oddsville/shared";

/**
 * The Reckoning: what each resident said for money, once it can be told. Every entry carries the proof a reader
 * needs: the seal on Hedera, the salt that opens it (checked here, and checkable by anyone), and the refund.
 */
export async function reckoning(db: Db, markets: Market[], names: Record<string, string>) {
  const question = (id: string | null) => markets.find((m) => m.id === id)?.question ?? null;
  const opened = (await revealedReceipts(db)).filter((r) => r.settledAt !== null);
  const records = await tipRecords(db);
  return {
    tipsters: Object.entries(records).map(([residentId, record]) => ({ residentId, name: names[residentId] ?? residentId, ...record })),
    revealed: opened.map((r) => ({
      id: r.questionId,
      residentId: r.residentId,
      name: names[r.residentId] ?? r.residentId,
      kind: r.marketId ? ("tip" as const) : ("answer" as const),
      asked: r.marketId ? question(r.marketId) : r.question,
      said: r.answer,
      mode: r.mode,
      verdict: r.verdict,
      paidFromOutside: r.counted,
      sealed: r.consensusTimestamp ? hashscanTransaction(r.consensusTimestamp) : null,
      // Anyone can redo this: sha256 over id, mode, answer and the salt, as in packages/hedera.
      hashMatches: commitmentOf({ questionId: r.questionId, mode: r.mode, answer: r.answer, salt: r.salt }) === r.commitment,
      refund: r.refundRef && !r.refundRef.startsWith("none") ? (r.refundRef.startsWith("0x") ? `https://sepolia.etherscan.io/tx/${r.refundRef}` : hashscanTransaction(r.refundRef)) : null,
    })),
  };
}
