import { insertEvents, type Movement } from "@oddsville/db";
import { createScratchDb, type ScratchDb } from "@oddsville/db/testing";
import type { Market, WorldEvent } from "@oddsville/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Town } from "../town";
import { encodePaymentResponseHeader } from "@x402/core/http";
import { createTrader } from "./trader";

let scratch: ScratchDb;
beforeAll(async () => {
  scratch = await createScratchDb();
});
afterAll(async () => {
  await scratch.drop();
});
beforeEach(async () => {
  await scratch.reset();
});

const market: Market = {
  id: "m-1",
  status: "open",
  question: "Will Dev be in the city?",
  headline: "h",
  subjects: ["dev"],
  closeDay: 3,
  openingProbability: 0.22,
  condition: { kind: "resident_location", residentId: "dev", location: "city" },
};

function setUp(wish: { action: "buy_yes" | "buy_no" | "hold"; amount: number }, dollars = 100, data?: Parameters<typeof createTrader>[0]["data"]) {
  const trades: { side: string; amount: number }[] = [];
  const recorded: Record<string, unknown>[] = [];
  const books: Omit<Movement, "agent">[] = [];
  const budgets: number[] = [];
  const model = { exhausted: false, broken: false };
  const town = {
    view: () => ({ clock: { day: 1, minute: 600, tick: 1 }, residents: [{ id: "dev", name: "Dev" }], markets: [market] }),
    considerTrade: async (input: { budget: number }) => {
      budgets.push(input.budget);
      return model.broken ? { ok: false as const, reason: "malformed" as const } : { ok: true as const, ...wish, reason: "Because.", model: "big" };
    },
    recordDefiDecision: async (decision: Record<string, unknown>) => (recorded.push(decision), []),
    status: () => ({ llm: model }),
  } as unknown as Pick<Town, "view" | "status" | "considerTrade" | "recordDefiDecision">;
  const trader = createTrader({
    db: scratch.db,
    town,
    markets: {
      ready: () => true,
      price: async () => 0.22,
      wallet: async () => ({ dollars, yes: 0, no: 0 }),
      trade: async (_id, side, amount) => (trades.push({ side, amount }), { hash: `0x${"1".repeat(64)}` as `0x${string}`, priceAfter: 0.3, gasTinybars: 500n }),
    },
    residentId: "juno",
    sellers: ["juno", "dev"],
    data,
    book: async (m) => void books.push(m),
    log: () => {},
  });
  return { trader, trades, recorded, books, budgets, model };
}

const past = (id: string, amount: number, day = 1, marketId = "m-1"): WorldEvent => ({
  id,
  tick: 1,
  day,
  minute: 500,
  type: "defi_decision",
  residentId: "juno",
  marketId,
  action: "buy_yes",
  amount,
  reason: "r",
  price: 0.2,
});

/** A seller who always answers with this sealed call. */
function tipping(answer: string): Parameters<typeof createTrader>[0]["data"] {
  const tip = {
    questionId: "t-1",
    residentId: "dev",
    marketId: "m-1",
    call: answer.startsWith("YES") ? "yes" : "no",
    reason: "r",
    answer,
    commitment: "a".repeat(64),
    receipt: { topicId: "0.0.2", sequenceNumber: 1, consensusTimestamp: "1.2", url: "https://hashscan.io/testnet/transaction/1.2" },
  };
  const paid = encodePaymentResponseHeader({ success: true, transaction: "0.0.5@1.2", network: "hedera:testnet" });
  return { buyTip: async () => new Response(JSON.stringify(tip), { headers: { "payment-response": paid } }), canAfford: async () => true, price: "100000", asset: "0.0.429274" };
}

describe("hedera trader", () => {
  it("holds whatever the model says when there is no tip to trade on", async () => {
    const { trader, trades, recorded } = setUp({ action: "buy_no", amount: 5 });
    await trader.run();
    expect(trades).toEqual([]);
    expect(recorded).toMatchObject([{ action: "hold", heldBy: "no tip to trade on" }]);
  });

  it("cuts the model's wish to the limit, trades, books the gas and records the decision", async () => {
    const { trader, trades, recorded, books } = setUp({ action: "buy_yes", amount: 500 }, 100, tipping("YES. I packed."));
    await trader.run();
    expect(trades).toEqual([{ side: "yes", amount: 20 }]);
    expect(books).toMatchObject([{ item: "tip" }, { kind: "cost", item: "trade_gas", amount: "500" }]);
    expect(recorded).toMatchObject([{ action: "buy_yes", amount: 20, price: 0.22, priceAfter: 0.3 }]);
  });

  it("records a hold without trading", async () => {
    const { trader, trades, recorded } = setUp({ action: "hold", amount: 0 });
    await trader.run();
    expect(trades).toEqual([]);
    expect(recorded).toMatchObject([{ action: "hold", amount: 0 }]);
  });

  it("decides each market once a day and counts what earlier days spent on it", async () => {
    await insertEvents(scratch.db, [past("a", 5)]);
    const today = setUp({ action: "buy_yes", amount: 10 });
    await today.trader.run();
    expect(today.recorded).toEqual([]);
    await scratch.reset();
    await insertEvents(scratch.db, [past("b", 20, 0 + 1, "m-9"), past("c", 20, 1, "m-8")]);
    const left = setUp({ action: "buy_yes", amount: 30 }, 100, tipping("YES. I packed."));
    await left.trader.run();
    expect(left.budgets).toEqual([20]);
  });

  it("does nothing when the wallet is nearly empty", async () => {
    const { trader, recorded, budgets } = setUp({ action: "buy_yes", amount: 5 }, 1);
    await trader.run();
    expect([recorded, budgets]).toEqual([[], []]);
  });

  it("buys a tip from someone the market is about, books it and names it in the decision", async () => {
    const asked: string[] = [];
    const tip = {
      questionId: "t-1",
      residentId: "dev",
      marketId: "m-1",
      call: "yes",
      reason: "I packed.",
      answer: "YES. I packed.",
      commitment: "a".repeat(64),
      receipt: { topicId: "0.0.2", sequenceNumber: 1, consensusTimestamp: "1.2", url: "https://hashscan.io/testnet/transaction/1.2" },
    };
    const paid = encodePaymentResponseHeader({ success: true, transaction: "0.0.5@1.2", network: "hedera:testnet" });
    const { trader, recorded, books, model } = setUp({ action: "hold", amount: 0 }, 100, {
      buyTip: async (seller, marketId) => (asked.push(`${seller} ${marketId}`), new Response(JSON.stringify(tip), { headers: { "payment-response": paid } })),
      canAfford: async () => true,
      price: "100000",
      asset: "0.0.429274",
    });
    model.exhausted = true;
    await trader.run();
    expect(asked).toEqual([]);
    Object.assign(model, { exhausted: false, broken: true });
    await trader.run();
    model.broken = false;
    await trader.run();
    expect(asked).toEqual(["dev m-1"]);
    expect(books).toMatchObject([{ kind: "cost", item: "tip", counterparty: "dev", ref: "0.0.5@1.2" }]);
    expect(recorded).toMatchObject([{ tipFrom: "dev", tipQuestionId: "t-1" }]);
  });
});
