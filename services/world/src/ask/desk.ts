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
import { tipText } from "@oddsville/agents";
import type { AnswerMode, AskReply, Side, TipReply } from "@oddsville/shared";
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
  /** A resident's shares in a market, for their tip. */
  holdingOf?: (residentId: string, marketId: string) => Promise<{ yes: number; no: number } | undefined>;
  log?: (message: string) => void;
};

/** Why a tip could not be sold; the payer is not charged. */
export class TipRefused extends Error {}

/** The business behind a paid question, apart from how it is paid for. */
export function createDesk(options: Options) {
  const { db, town, scenario, submit, receiptsTopic, asset, ownAccounts, broker, holdingOf, log = () => {} } = options;
  const busy = new Set<string>();

  const traderFor = (residentId: string) => (broker?.residentId === residentId ? broker : undefined);

  async function prepare(residentId: string, question: string, amount: string): Promise<AskReply> {
    const script = scriptedAnswer(scenario, residentId, await settledCount(db, residentId));
    const price = `${fromBaseUnits(amount, asset)} ${assetName(asset)}`;
    const answer = await town.consider(residentId, question, price, script);
    if (!answer.ok) throw new Error(`no answer from the model: ${answer.reason}`);

    return seal({ residentId, question, mode: answer.mode, text: answer.text, amount });
  }

  /** A paid answer or tip: saved with its salt, its fingerprint sent to Hedera, and returned once it has consensus. */
  async function seal(input: {
    residentId: string;
    question: string;
    mode: AnswerMode;
    text: string;
    amount: string;
    tip?: { marketId: string; call: Side; guestAddress?: string | undefined };
  }): Promise<AskReply> {
    const { residentId, question, mode, text, amount, tip } = input;
    const questionId = `${tip ? "t" : "q"}-${randomUUID()}`;
    const salt = makeSalt();
    const commitment = commitmentOf({ questionId, mode, answer: text, salt });
    // Saved first: a receipt on chain whose salt was lost could never be opened.
    const askedDay = town.view().clock.day;
    await insertReceipt(db, {
      questionId,
      residentId,
      question,
      mode,
      answer: text,
      salt,
      commitment,
      asset,
      amount,
      askedDay,
      ...(tip ? { marketId: tip.marketId, call: tip.call, guestAddress: tip.guestAddress ?? null } : {}),
    });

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
      answer: text,
      commitment,
      receipt: { topicId: receiptsTopic, sequenceNumber, consensusTimestamp, url },
    };
  }

  /** A tip: the resident's sealed call on one open market. The payer's guest wallet, if any, takes an ODD refund. */
  async function prepareTip(residentId: string, marketId: string, amount: string, guestAddress?: string): Promise<TipReply> {
    const price = `${fromBaseUnits(amount, asset)} ${assetName(asset)}`;
    const holding = await holdingOf?.(residentId, marketId).catch(() => undefined);
    const tip = await town.considerTip(residentId, marketId, price, holding);
    if (!tip.ok) {
      if (tip.reason === "closed") throw new TipRefused("that market is not open");
      throw new Error(`no tip from the model: ${tip.reason}`);
    }
    const question = `Tip on ${marketId}`;
    const reply = await seal({ residentId, question, mode: tip.mode, text: tipText(tip.call, tip.reason), amount, tip: { marketId, call: tip.call, guestAddress } });
    return { ...reply, marketId, call: tip.call, reason: tip.reason };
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
      ...(receipt.marketId ? { marketId: receipt.marketId } : {}),
      note: receipt.marketId
        ? `A stranger paid for your tip on ${receipt.marketId}. You gave ${receipt.mode === "lie" ? "a call you believe is wrong" : "your honest call"}: "${receipt.answer}"`
        : `A stranger paid to ask: ${JSON.stringify(receipt.question)} You answered with ${AS[receipt.mode]}: "${receipt.answer}"`,
    });
  }

  return {
    prepare,
    prepareTip,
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
