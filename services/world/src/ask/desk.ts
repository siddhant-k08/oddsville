import {
  addProofLink,
  findReceipt,
  insertReceipt,
  receiptConfirmed,
  settledCount,
  settleReceipt,
  type Db,
} from "@oddsville/db";
import { scriptedAnswer, type Scenario } from "@oddsville/engine";
import {
  answerWithin,
  assetName,
  commitmentOf,
  fromBaseUnits,
  hashscanTransaction,
  makeSalt,
  NETWORK,
  receiptMessage,
  type Submit,
} from "@oddsville/hedera";
import type { AnswerMode, AskReply } from "@oddsville/shared";
import { randomUUID } from "node:crypto";
import type { Town } from "../town";

const RECEIPT_TIMEOUT_MS = 45_000;
const AS: Record<AnswerMode, string> = { truth: "the truth", lie: "a lie", refuse: "a refusal" };

/** A resident who trades on their own account: own price, own receipt fees, own books. */
export type DeskBroker = {
  residentId: string;
  accountId: string;
  quote: () => Promise<{ quiet: boolean; amount: string }>;
  submit: Submit;
  sold: (settlement: { transaction: string; payer?: string | undefined }, amount: string) => Promise<void>;
};

type Options = {
  db: Db;
  town: Town;
  scenario: Scenario;
  submit: Submit;
  receiptsTopic: string;
  asset: string;
  ownAccounts: string[];
  broker?: DeskBroker;
  log?: (message: string) => void;
};

/** The business behind a paid question, apart from how it is paid for. */
export function createDesk(options: Options) {
  const { db, town, scenario, submit, receiptsTopic, asset, ownAccounts, broker, log = () => {} } = options;
  const busy = new Set<string>();

  const traderFor = (residentId: string) => (broker?.residentId === residentId ? broker : undefined);

  async function prepare(residentId: string, question: string, amount: string): Promise<AskReply> {
    const script = scriptedAnswer(scenario, residentId, await settledCount(db, residentId));
    const price = `${fromBaseUnits(amount, asset)} ${assetName(asset)}`;
    const answer = await town.consider(residentId, question, price, script);
    if (!answer.ok) throw new Error(`no answer from the model: ${answer.reason}`);

    const questionId = `q-${randomUUID()}`;
    const salt = makeSalt();
    const commitment = commitmentOf({ questionId, mode: answer.mode, answer: answer.text, salt });
    // Saved first: a receipt on chain whose salt was lost could never be opened.
    const askedDay = town.view().clock.day;
    await insertReceipt(db, { questionId, residentId, question, mode: answer.mode, answer: answer.text, salt, commitment, asset, amount, askedDay });

    const sent = await answerWithin(
      RECEIPT_TIMEOUT_MS,
      (traderFor(residentId)?.submit ?? submit)(receiptsTopic, receiptMessage({ questionId, residentId, commitment, question })),
    );
    const { sequenceNumber, consensusTimestamp } = sent;
    const url = hashscanTransaction(consensusTimestamp);
    await db.transaction(async (tx) => {
      await receiptConfirmed(tx, questionId, { topicId: receiptsTopic, sequenceNumber, consensusTimestamp });
      await addProofLink(tx, { feature: "receipt", network: NETWORK, ref: consensusTimestamp, url });
    });
    return {
      questionId,
      residentId,
      answer: answer.text,
      commitment,
      receipt: { topicId: receiptsTopic, sequenceNumber, consensusTimestamp, url },
    };
  }

  /** Called once the money has moved. Returns the town events this caused. */
  async function settled(questionId: string, settlement: { transaction: string; payer?: string | undefined }) {
    const receipt = await findReceipt(db, questionId);
    if (!receipt) throw new Error(`no receipt ${questionId}`);
    const { transaction, payer = "unknown" } = settlement;
    const counted = settlement.payer !== undefined && !ownAccounts.includes(payer);
    await db.transaction(async (tx) => {
      await settleReceipt(tx, questionId, { payer, paymentTransaction: transaction, counted });
      await addProofLink(tx, { feature: "x402_payment", network: NETWORK, ref: transaction, url: hashscanTransaction(transaction) });
    });
    log(`paid question to ${receipt.residentId} settled: ${transaction} from ${payer}${counted ? "" : " (not counted)"}`);
    await traderFor(receipt.residentId)
      ?.sold(settlement, receipt.amount)
      .catch((error: unknown) => log(`could not book the sale ${transaction}: ${error instanceof Error ? error.message : String(error)}`));
    return town.recordPaidAnswer({
      residentId: receipt.residentId,
      questionId,
      commitment: receipt.commitment,
      note: `A stranger paid to ask: ${JSON.stringify(receipt.question)} You answered with ${AS[receipt.mode]}: "${receipt.answer}"`,
    });
  }

  return {
    prepare,
    settled,
    broker,
    /** One paid question per resident at a time, so a seeded beat cannot be taken twice. */
    claim(residentId: string): boolean {
      if (busy.has(residentId)) return false;
      busy.add(residentId);
      return true;
    },
    release: (residentId: string) => void busy.delete(residentId),
  };
}
export type Desk = ReturnType<typeof createDesk>;
