import { budgetFor, callOf, edgeGate, withinLimits } from "@oddsville/agents";
import { recentEvents, type Db, type Movement } from "@oddsville/db";
import { HBAR_ASSET } from "@oddsville/hedera";
import { TipReply, type Market, type WorldEvent } from "@oddsville/shared";
import type { HederaMarkets } from "@oddsville/uniswap";
import { decodePaymentResponseHeader } from "@x402/core/http";
import type { PayTip } from "../ask/demo";
import type { Town } from "../town";

const HISTORY = 400;

type Options = {
  db: Db;
  town: Pick<Town, "view" | "status" | "considerTrade" | "recordDefiDecision">;
  markets: Pick<HederaMarkets, "ready" | "price" | "wallet" | "trade">;
  residentId: string;
  /** Residents who sell tips, which is whoever has an account of their own. */
  sellers: string[];
  /** Buys a tip from the agent's own account, and says whether it can afford one. */
  data?: { buyTip: PayTip; canAfford: () => Promise<boolean>; price: string; asset: string } | undefined;
  book: (movement: Omit<Movement, "agent">) => Promise<void>;
  log: (message: string) => void;
};

type Decision = Extract<WorldEvent, { type: "defi_decision" }>;

const describeError = (error: unknown) => (error instanceof Error ? error.message.slice(0, 200) : String(error));

/**
 * The broker's trading desk on Hedera. At most one decision per market per game day: it buys a tip when it can
 * afford one, reads the news and the pool, asks the model, cuts the answer to the spending limits, trades, and puts
 * the decision (a hold too) on the public log.
 */
export function createTrader({ db, town, markets, residentId, sellers, data, book, log }: Options) {
  /** Tips paid for and not yet used in a decision, so a failed one is never bought twice. */
  const bought = new Map<string, { from: string; text: string; questionId: string }>();
  const history = async () => (await recentEvents(db, ["defi_decision"], HISTORY)).filter((e): e is Decision => e.type === "defi_decision");

  /** The open market this day has not been decided for, preferring the one looked at least. */
  function next(open: Market[], past: Decision[], day: number) {
    const times = (m: Market) => past.filter((d) => d.marketId === m.id).length;
    return open
      .filter((m) => markets.ready(m.id) && !past.some((d) => d.marketId === m.id && d.day === day))
      .sort((a, b) => times(a) - times(b))[0];
  }

  async function buyData(market: Market, past: Decision[]) {
    if (!data || !(await data.canAfford())) return undefined;
    const others = sellers.filter((id) => id !== residentId);
    const asked = (id: string) => past.filter((d) => d.tipFrom === id).length;
    // Someone the market is about first, then whoever has been asked least.
    const [seller] = [...others].sort((a, b) => Number(market.subjects.includes(b)) - Number(market.subjects.includes(a)) || asked(a) - asked(b));
    if (!seller) return undefined;
    try {
      const response = await data.buyTip(seller, market.id);
      const header = response.headers.get("payment-response");
      if (!response.ok || !header) throw new Error(`not delivered (${response.status})`);
      const { transaction } = decodePaymentResponseHeader(header);
      await book({ kind: "cost", item: "tip", asset: data.asset, amount: data.price, counterparty: seller, ref: transaction, counted: false });
      const tip = TipReply.parse(await response.json());
      return { from: seller, text: tip.answer, questionId: tip.questionId };
    } catch (error) {
      log(`defi: no tip from ${seller}: ${describeError(error)}`);
      return undefined;
    }
  }

  return {
    async run() {
      // Without a model there is no decision, so nothing is spent.
      if (town.status().llm.exhausted) return;
      const view = town.view();
      const day = view.clock.day;
      const past = await history();
      const market = next(view.markets.filter((m) => m.status === "open"), past, day);
      if (!market) return;
      const wallet = await markets.wallet(market.id);
      const sum = (list: Decision[]) => list.reduce((total, d) => total + d.amount, 0);
      const budget = budgetFor({ market: sum(past.filter((d) => d.marketId === market.id)), day: sum(past.filter((d) => d.day === day)) }, wallet.dollars);
      if (budget === 0) return;
      const price = await markets.price(market.id);
      const key = `${market.id}:${day}`;
      const tip = bought.get(key) ?? (await buyData(market, past));
      if (tip) bought.set(key, tip);
      const name = (id: string) => view.residents.find((r) => r.id === id)?.name ?? id;
      const decision = await town.considerTrade({
        residentId,
        market,
        price,
        dollars: wallet.dollars,
        holding: wallet,
        budget,
        ...(tip ? { tip: { from: name(tip.from), text: tip.text } } : {}),
      });
      if (!decision.ok) {
        log(`defi: no decision on ${market.id}: ${decision.reason}`);
        return;
      }
      // Code's edge rule first, then the spending limits.
      const heldBy = edgeGate(decision.action, tip ? callOf(tip.text) : undefined, price);
      const limited = heldBy ? { action: "hold" as const, amount: 0, cut: false } : withinLimits(decision, budget);
      let done: { hash: string; priceAfter: number; gasTinybars: bigint } | undefined;
      if (limited.action !== "hold") {
        done = await markets.trade(market.id, limited.action === "buy_yes" ? "yes" : "no", limited.amount);
        await book({ kind: "cost", item: "trade_gas", asset: HBAR_ASSET, amount: done.gasTinybars.toString(), counterparty: "hedera", ref: done.hash, counted: false });
      }
      bought.delete(key);
      await town.recordDefiDecision({
        residentId,
        marketId: market.id,
        action: limited.action,
        amount: limited.amount,
        reason: decision.reason,
        price,
        ...(tip ? { tipFrom: tip.from, tipQuestionId: tip.questionId } : {}),
        ...(done ? { priceAfter: done.priceAfter, txRef: done.hash } : {}),
        ...(heldBy ? { heldBy } : {}),
      });
      log(`defi: ${residentId} ${limited.action} ${limited.amount} on ${market.id} at ${Math.round(price * 100)}%${limited.cut ? " (cut to the limit)" : ""}${done ? `: ${done.hash}` : ""}`);
    },
    history,
  };
}
