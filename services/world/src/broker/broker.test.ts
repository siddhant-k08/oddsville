import { insertReceipt, pendingCount, readLedger, settleReceipt } from "@oddsville/db";
import { createScratchDb, type ScratchDb } from "@oddsville/db/testing";
import { heroScenario } from "@oddsville/engine";
import type { Submit } from "@oddsville/hedera";
import { BrokerView } from "@oddsville/shared";
import { encodePaymentResponseHeader } from "@x402/core/http";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Pay } from "../ask/demo";
import { fakeBrain } from "../testing/fake";
import { openTown, type Town } from "../town";
import { createBroker } from "./broker";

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

const { config, scenario } = heroScenario();
const USDC = "0.0.429274";

async function townWithMarket() {
  const fake = fakeBrain(({ prompt }) => (prompt.includes("stranger paid") ? '{"mode":"truth","text":"Yes."}' : '{"actions":[]}'));
  const town = await openTown({ db: scratch.db, config, brain: fake.brain, gazette: scenario });
  for (let i = 0; i < 12; i++) {
    await town.step();
    await town.idle();
  }
  return { town, fake };
}

type SetUp = { town?: Town; funds?: bigint; tinybars?: bigint; reply?: (residentId: string) => Response };

async function setUp(options: SetUp = {}) {
  const town = options.town ?? (await townWithMarket()).town;
  const wallet = { tinybars: options.tinybars ?? 500_000_000n, funds: options.funds ?? 1_000_000n };
  const bought: { residentId: string; question: string }[] = [];
  let tips = 0;
  const pay: Pay = async (residentId, question) => {
    bought.push({ residentId, question });
    if (options.reply) return options.reply(residentId);
    const header = encodePaymentResponseHeader({ success: true, transaction: `tip-${++tips}`, network: "hedera:testnet" });
    const body = {
      questionId: `q-tip-${tips}`,
      residentId,
      answer: "The ovens are cold.",
      commitment: "a".repeat(64),
      receipt: { topicId: "0.0.2", sequenceNumber: 1, consensusTimestamp: "1.2", url: "https://hashscan.io/testnet/transaction/1.2" },
    };
    return new Response(JSON.stringify(body), { headers: { "payment-response": header } });
  };
  const submit: Submit = async () => ({ transactionId: "fee-tx", consensusTimestamp: "9.1", sequenceNumber: 4, fee: "430000" });
  const broker = createBroker({
    db: scratch.db,
    town,
    scenario,
    accountId: "0.0.700",
    asset: USDC,
    basePrice: "100000",
    balances: async () => wallet,
    submit,
    pay,
    ownAccounts: ["0.0.200"],
  });
  return { broker, town, bought, wallet };
}

const sale = (n: number, payer = "0.0.9") => ({ transaction: `sale-${n}`, payer });
const entries = () => readLedger(scratch.db, "juno");
const ledgerMessages = async () =>
  (await scratch.db.execute(sql`select body from outbound_queue where topic = 'ledger' order by id`)).rows.map((r) => JSON.parse(String(r.body)));

describe("the broker's books", () => {
  it("records a sale and publishes it to the ledger topic", async () => {
    const { broker } = await setUp();
    await broker.sold(sale(1), "120000");
    expect(await entries()).toMatchObject([{ kind: "revenue", item: "answer_sale", amount: "120000", counterparty: "0.0.9", ref: "sale-1", counted: true }]);
    expect(await ledgerMessages()).toMatchObject([{ v: 1, type: "ledger", agent: "juno", account: "0.0.700", kind: "revenue", amount: "120000" }]);
  });

  it("does not count money from our own accounts as outside revenue", async () => {
    const { broker } = await setUp();
    await broker.sold(sale(1, "0.0.200"), "120000");
    expect(await entries()).toMatchObject([{ counted: false }]);
  });

  it("pays its own receipt fees and books them as a cost", async () => {
    const { broker } = await setUp();
    expect(await broker.submit("0.0.2", "{}")).toMatchObject({ consensusTimestamp: "9.1" });
    expect(await entries()).toMatchObject([{ kind: "cost", item: "receipt_fee", asset: "0.0.0", amount: "430000", ref: "fee-tx" }]);
  });

  it("writes each movement once, even if told twice", async () => {
    const { broker } = await setUp();
    const before = await pendingCount(scratch.db);
    await broker.sold(sale(1), "120000");
    await broker.sold(sale(1), "120000");
    expect(await pendingCount(scratch.db)).toBe(before + 1);
  });
});

describe("buying tips", () => {
  it("spends nothing before it has earned", async () => {
    const { broker, bought } = await setUp();
    await broker.buyTip();
    expect(bought).toEqual([]);
  });

  it("buys one tip for each sale, about a market, and remembers it", async () => {
    const { town, fake } = await townWithMarket();
    const { broker, bought } = await setUp({ town });
    await broker.sold(sale(1), "120000");
    await broker.buyTip();
    await broker.buyTip();
    expect(bought).toHaveLength(1);
    expect(bought[0]?.question).toContain("bakery");
    expect((await entries()).at(-1)).toMatchObject({ kind: "cost", item: "tip", amount: "100000", counterparty: "mara", ref: "tip-1" });
    await town.consider("juno", "What have you heard?", "0.12 USDC");
    expect(fake.provider.requests.at(-1)?.prompt).toContain("The ovens are cold.");
  });

  it("never buys from itself, or takes a seeded answer meant for someone else", async () => {
    const { broker, bought } = await setUp();
    for (let n = 1; n <= 4; n++) {
      await broker.sold(sale(n), "120000");
      await broker.buyTip();
    }
    expect(new Set(bought.map((b) => b.residentId))).toEqual(new Set(["mara"]));
  });

  it("may ask Dev once the seeded answer has been given to someone", async () => {
    const draft = { questionId: "q-first", residentId: "dev", question: "?", mode: "lie" as const, answer: "No.", salt: "a".repeat(32), commitment: "b".repeat(64), asset: USDC, amount: "100000", askedDay: 1 };
    await insertReceipt(scratch.db, draft);
    const { town } = await townWithMarket();
    await settleReceipt(scratch.db, "q-first", { payer: "0.0.9", paymentTransaction: "t", counted: true });
    const { broker, bought } = await setUp({ town });
    for (let n = 1; n <= 2; n++) {
      await broker.sold(sale(n), "120000");
      await broker.buyTip();
    }
    expect(new Set(bought.map((b) => b.residentId))).toEqual(new Set(["mara", "dev"]));
  });

  it.each([
    ["cannot afford it", { funds: 99_999n }],
    ["cannot pay for its own receipts", { tinybars: 1000n }],
  ])("buys nothing when it %s", async (_name, wallet) => {
    const { broker, bought } = await setUp(wallet);
    await broker.sold(sale(1), "120000");
    await broker.buyTip();
    expect(bought).toEqual([]);
  });

  it("buys nothing while there is no market to trade on", async () => {
    const town = await openTown({ db: scratch.db, config, brain: fakeBrain().brain });
    const { broker, bought } = await setUp({ town });
    await broker.sold(sale(1), "120000");
    await broker.buyTip();
    expect(bought).toEqual([]);
  });

  it("books no cost for a tip that was not delivered", async () => {
    const { broker } = await setUp({ reply: () => new Response("{}", { status: 503 }) });
    await broker.sold(sale(1), "120000");
    await broker.buyTip();
    expect((await entries()).filter((e) => e.item === "tip")).toEqual([]);
  });
});

describe("the broker's public face", () => {
  it("shows its price, balances, totals and every movement with a link", async () => {
    const { broker } = await setUp();
    await broker.sold(sale(1), "120000");
    await broker.sold(sale(2, "0.0.200"), "120000");
    await broker.submit("0.0.2", "{}");
    await broker.buyTip();
    const view = BrokerView.parse(await broker.view());
    expect(view).toMatchObject({ resident: "juno", account: "0.0.700", quiet: false, price: { asset: USDC, amount: "120000" } });
    expect(view.totals).toEqual({ revenue: "240000", outsideRevenue: "120000", tips: "100000", receiptFeesTinybars: "430000" });
    expect(view.entries).toHaveLength(4);
    expect(view.entries[0]?.url).toContain("hashscan.io");
  });

  it("answers for its balance even when the mirror node is down", async () => {
    const { town } = await townWithMarket();
    const broker = createBroker({
      db: scratch.db,
      town,
      scenario,
      accountId: "0.0.700",
      asset: USDC,
      basePrice: "100000",
      balances: async () => Promise.reject(new Error("mirror down")),
      submit: async () => Promise.reject(new Error("unused")),
      pay: async () => new Response(),
      ownAccounts: [],
    });
    // Not knowing what it holds, it does not promise a receipt it may be unable to pay for.
    expect(await broker.quote()).toMatchObject({ quiet: true });
  });
});
