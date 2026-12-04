import { enqueue, insertLedger, readLedger, settledCount, type Db, type Movement } from "@oddsville/db";
import { scriptedAnswer, type Scenario } from "@oddsville/engine";
import { hashscanAccount, hashscanTransaction, HBAR_ASSET, type Balances, type Submit } from "@oddsville/hedera";
import { AskReply, type BrokerView } from "@oddsville/shared";
import { decodePaymentResponseHeader } from "@x402/core/http";
import type { Pay } from "../ask/demo";
import type { Town } from "../town";
import { maxPrice, quote } from "./pricing";

const BALANCE_MS = 20_000;
const REST_AFTER_FAILURE_MS = 5 * 60_000;

type Options = {
  db: Db;
  town: Pick<Town, "view" | "remember">;
  scenario: Scenario;
  accountId: string;
  /** What answers and tips are paid in. */
  asset: string;
  /** The town's price for a question, which is what a tip costs. */
  basePrice: string;
  balances: () => Promise<Balances>;
  /** Writes to HCS at the broker's own expense. */
  submit: Submit;
  /** Asks another resident a question, paid from the broker's account. */
  pay: Pay;
  /** Money from these is ours, not revenue from outside. */
  ownAccounts: string[];
  log?: (message: string) => void;
  now?: () => number;
};

const describeError = (error: unknown) => (error instanceof Error ? error.message : String(error));
const sum = (entries: Movement[]) => entries.reduce((total, e) => total + BigInt(e.amount), 0n).toString();

/**
 * The information broker: a resident with an account of their own who sells answers, pays for the
 * receipts that prove them, and spends part of what they earn buying tips from the others.
 */
export function createBroker(options: Options) {
  const { db, town, scenario, accountId, asset, balances, pay, ownAccounts } = options;
  const log = options.log ?? (() => {});
  const now = options.now ?? Date.now;
  const base = BigInt(options.basePrice);
  const residentId = scenario.brokerId;
  let cached: { at: number; value: Promise<Balances | undefined> } | undefined;
  let buying = false;
  let restUntil = 0;

  function holdings() {
    if (!cached || now() - cached.at > BALANCE_MS) {
      const value = balances().catch((error: unknown) => {
        log(`broker balance unknown: ${describeError(error)}`);
        cached = undefined;
        return undefined;
      });
      cached = { at: now(), value };
    }
    return cached.value;
  }

  async function currentQuote() {
    const held = await holdings();
    // Not knowing what it holds, it does not promise a receipt it may be unable to pay for.
    return held ? quote(held, base) : { quiet: true, amount: maxPrice(base).toString() };
  }

  /** Puts a movement on the books and queues it for the public ledger topic, once. */
  async function record(movement: Omit<Movement, "agent">) {
    const entry = { agent: residentId, ...movement };
    await db.transaction(async (tx) => {
      if (!(await insertLedger(tx, entry))) return;
      const body = JSON.stringify({ v: 1, type: "ledger", account: accountId, ...entry });
      await enqueue(tx, [{ topic: "ledger", body, eventIds: [], feature: `ledger_${entry.item}` }]);
    });
  }

  const submit: Submit = async (topicId, body) => {
    const sent = await options.submit(topicId, body);
    if (sent.fee) {
      await record({
        kind: "cost",
        item: "receipt_fee",
        asset: HBAR_ASSET,
        amount: sent.fee,
        counterparty: "hedera",
        ref: sent.transactionId,
        counted: false,
      }).catch((error: unknown) => log(`could not book a receipt fee: ${describeError(error)}`));
    }
    return sent;
  };

  async function sold(settlement: { transaction: string; payer?: string | undefined }, amount: string) {
    const { transaction, payer } = settlement;
    const outside = payer !== undefined && payer !== accountId && !ownAccounts.includes(payer);
    await record({
      kind: "revenue",
      item: "answer_sale",
      asset,
      amount,
      counterparty: payer ?? "unknown",
      ref: transaction,
      counted: outside,
    });
  }

  /** Someone an open market is about, asked least so far, whose answer would not spoil a seeded beat. */
  async function chooseSource(books: Movement[]) {
    const open = town.view().markets.filter((m) => m.status === "open").reverse();
    const options: { residentId: string; question: string; asked: number }[] = [];
    for (const market of open) {
      for (const id of market.subjects) {
        if (id === residentId || options.some((o) => o.residentId === id)) continue;
        if (scriptedAnswer(scenario, id, await settledCount(db, id))) continue;
        const asked = books.filter((e) => e.item === "tip" && e.counterparty === id).length;
        options.push({ residentId: id, question: `What do you know that bears on this: ${market.question}`.slice(0, 280), asked });
      }
    }
    return options.sort((a, b) => a.asked - b.asked)[0];
  }

  async function purchase() {
    const books = await readLedger(db, residentId);
    const count = (item: string) => books.filter((e) => e.item === item).length;
    // At most one tip for each answer sold: it only spends what it has earned.
    if (count("tip") >= count("answer_sale")) return;
    const held = await holdings();
    if (!held || quote(held, base).quiet || held.funds < base) return;
    const source = await chooseSource(books);
    if (!source) return;

    const response = await pay(source.residentId, source.question);
    const header = response.headers.get("payment-response");
    if (!response.ok || !header) throw new Error(`the tip was not delivered (${response.status})`);
    const { transaction } = decodePaymentResponseHeader(header);
    await record({
      kind: "cost",
      item: "tip",
      asset,
      amount: options.basePrice,
      counterparty: source.residentId,
      ref: transaction,
      counted: false,
    });
    const tip = AskReply.parse(await response.json());
    const name = town.view().residents.find((r) => r.id === source.residentId)?.name ?? source.residentId;
    await town.remember(residentId, `You bought a tip from ${name}: "${tip.answer}"`);
    cached = undefined;
    log(`broker bought a tip from ${source.residentId}: ${transaction}`);
  }

  return {
    residentId,
    accountId,
    quote: currentQuote,
    submit,
    sold,
    /** Anything else that belongs in the agent's books. */
    record,
    /** Whether it holds enough to buy one tip and still prove its own sales. */
    async canAfford() {
      cached = undefined;
      const held = await holdings();
      return Boolean(held && !quote(held, base).quiet && held.funds >= base);
    },
    /** Safe to call often: it buys only when a sale has not yet been followed by a tip. */
    async buyTip() {
      if (buying || now() < restUntil) return;
      buying = true;
      try {
        await purchase();
      } catch (error) {
        restUntil = now() + REST_AFTER_FAILURE_MS;
        log(`broker could not buy a tip: ${describeError(error)}`);
      } finally {
        buying = false;
      }
    },
    async view(): Promise<BrokerView> {
      const [books, held, price] = await Promise.all([readLedger(db, residentId), holdings(), currentQuote()]);
      const sales = books.filter((e) => e.item === "answer_sale");
      return {
        resident: residentId,
        account: accountId,
        accountUrl: hashscanAccount(accountId),
        quiet: price.quiet,
        price: { asset, amount: price.amount },
        balances: held ? { tinybars: held.tinybars.toString(), funds: held.funds.toString() } : null,
        totals: {
          revenue: sum(sales),
          outsideRevenue: sum(sales.filter((e) => e.counted)),
          tips: sum(books.filter((e) => e.item === "tip")),
          receiptFeesTinybars: sum(books.filter((e) => e.item === "receipt_fee")),
        },
        entries: books.map(({ kind, item, asset, amount, counterparty, ref, counted, createdAt }) => ({
          kind,
          item,
          asset,
          amount,
          counterparty,
          ref,
          counted,
          at: createdAt.toISOString(),
          url: hashscanTransaction(ref),
        })),
      };
    },
  };
}
