import { findReceipt, listProofLinks, readEvents } from "@oddsville/db";
import { createScratchDb, type ScratchDb } from "@oddsville/db/testing";
import { heroScenario } from "@oddsville/engine";
import { commitmentOf, type Submit } from "@oddsville/hedera";
import { AskReply, TipReply } from "@oddsville/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fakeBrain } from "../testing/fake";
import { fakeFacilitator, PAYER, payAndAsk, payAndTip, SETTLEMENT } from "../testing/x402";
import { openTown } from "../town";
import { createDesk, type DeskBroker } from "./desk";
import { askRoutes } from "./routes";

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
const RECEIPTS = "0.0.200";
const price = { asset: "0.0.429274", amount: "100000", priceLabel: "0.10 USDC" };

type SetUp = { model?: () => Promise<void>; ownAccounts?: string[]; facilitatorDown?: boolean; broker?: Partial<DeskBroker> };

async function setUp({ model, ownAccounts = [], facilitatorDown = false, broker }: SetUp = {}) {
  const log: string[] = [];
  const sent: { topicId: string; body: string }[] = [];
  const hedera = { down: false, modelDown: false };
  const submit: Submit = async (topicId, body) => {
    if (hedera.down) throw new Error("BUSY");
    log.push("receipt");
    sent.push({ topicId, body });
    return { transactionId: "tx", consensusTimestamp: `200.00000000${sent.length}`, sequenceNumber: sent.length };
  };
  const fake = fakeBrain(async ({ jsonSchema }) => {
    await model?.();
    if (hedera.modelDown) return "nonsense";
    if (JSON.stringify(jsonSchema).includes('"call"')) return JSON.stringify({ mode: "lie", call: "no", reason: "He is not going anywhere." });
    const lie = JSON.stringify(jsonSchema).includes('"enum":["lie"]');
    return JSON.stringify(lie ? { mode: "lie", text: "I am staying put." } : { mode: "truth", text: "Honestly, yes." });
  });
  const town = await openTown({ db: scratch.db, config, brain: fake.brain });
  const facilitator = fakeFacilitator(log, facilitatorDown);
  const recorded: string[] = [];
  const sales: { transaction: string; amount: string }[] = [];
  const brokerFees: string[] = [];
  const juno: DeskBroker = {
    residentId: "juno",
    accountId: "0.0.700",
    quote: async () => ({ quiet: false, amount: "150000" }),
    submit: async (topicId, body) => {
      brokerFees.push(body);
      return submit(topicId, body);
    },
    sold: async ({ transaction }, amount) => void sales.push({ transaction, amount }),
    ...broker,
  };
  const desk = createDesk({ db: scratch.db, town, scenario, submit, receiptsTopic: RECEIPTS, ownAccounts, broker: juno, ...price });
  const app = askRoutes({
    desk,
    town,
    facilitator: facilitator.client,
    payTo: "0.0.100",
    accounts: { dev: "0.0.300", priya: "0.0.301" },
    ...price,
    onRecorded: (events) => recorded.push(...events.map((e) => e.type)),
  });
  return { app, town, facilitator, hedera, log, sent, recorded, fake, sales, brokerFees };
}

const question = { question: "Are you staying at the bakery?" };
const paidEvents = async () => (await readEvents(scratch.db)).filter((s) => s.event.type === "paid_answer");

describe("paid questions", () => {
  it("asks for payment first, naming the price and the resident's own account", async () => {
    const { app, fake } = await setUp();
    const response = await app.request("/residents/dev/ask", { method: "POST" });
    expect(response.status).toBe(402);
    const required = JSON.parse(Buffer.from(response.headers.get("payment-required") ?? "", "base64").toString());
    expect(required.accepts[0]).toMatchObject({ scheme: "exact", network: "hedera:testnet", asset: price.asset, amount: price.amount, payTo: "0.0.300" });
    expect(fake.provider.requests).toHaveLength(0);
  });

  const quoted = async (app: { request: (p: string, i?: RequestInit) => Response | Promise<Response> }, resident: string) => {
    const response = await app.request(`/residents/${resident}/ask`, { method: "POST" });
    return JSON.parse(Buffer.from(response.headers.get("payment-required") ?? "", "base64").toString()).accepts[0];
  };

  it("sells the broker's answers at its own price, into its own account", async () => {
    const { app } = await setUp();
    expect(await quoted(app, "juno")).toMatchObject({ payTo: "0.0.700", amount: "150000" });
    expect(await quoted(app, "mara")).toMatchObject({ payTo: "0.0.100", amount: "100000" });
  });

  it("has the broker pay for its own receipt and tells it what it earned", async () => {
    const { app, sales, brokerFees, fake } = await setUp();
    const reply = AskReply.parse(await (await payAndAsk(app, "juno", question)).json());
    expect(brokerFees).toHaveLength(1);
    expect(sales).toEqual([{ transaction: SETTLEMENT, amount: "150000" }]);
    expect(await findReceipt(scratch.db, reply.questionId)).toMatchObject({ amount: "150000" });
    expect(fake.provider.requests[0]?.prompt).toContain("0.15 USDC");
  });

  it("leaves other residents' receipts and money to the town", async () => {
    const { app, sales, brokerFees } = await setUp();
    await payAndAsk(app, "mara", question);
    expect([brokerFees.length, sales.length]).toEqual([0, 0]);
  });

  it("sells nothing from a broker gone quiet, and asks for no money", async () => {
    const { app } = await setUp({ broker: { quote: async () => ({ quiet: true, amount: "150000" }) } });
    const response = await app.request("/residents/juno/ask", { method: "POST" });
    expect(response.status).toBe(503);
    expect(response.headers.get("payment-required")).toBeNull();
  });

  it("does not ask anyone to pay for a resident who does not exist", async () => {
    const { app } = await setUp();
    expect((await app.request("/residents/ghost/ask", { method: "POST" })).status).toBe(404);
  });

  it("puts the receipt on Hedera before it takes the money or answers", async () => {
    const { app, log, sent } = await setUp();
    const response = await payAndAsk(app, "dev", question);
    expect(response.status).toBe(200);
    expect(log).toEqual(["verify", "receipt", "settle"]);
    const reply = AskReply.parse(await response.json());
    expect(reply.answer).toBe("I am staying put.");
    expect(reply.receipt).toMatchObject({ topicId: RECEIPTS, consensusTimestamp: "200.000000001" });
    expect(sent[0]?.topicId).toBe(RECEIPTS);
    expect(sent[0]?.body).toContain(reply.commitment);
    expect(sent[0]?.body).not.toContain("staying");
  });

  it("keeps what is needed to prove the lie later, and says nothing of it now", async () => {
    const { app } = await setUp();
    const body = await (await payAndAsk(app, "dev", question)).text();
    expect(body).not.toMatch(/lie|salt|mode/);
    const reply = AskReply.parse(JSON.parse(body));
    const receipt = await findReceipt(scratch.db, reply.questionId);
    expect(receipt).toMatchObject({ mode: "lie", question: question.question, payer: PAYER, paymentTransaction: SETTLEMENT, counted: true });
    expect(commitmentOf({ questionId: reply.questionId, mode: "lie", answer: reply.answer, salt: receipt?.salt ?? "" })).toBe(reply.commitment);
  });

  it("logs the answer to the town and keeps proof links for the receipt and the payment", async () => {
    const { app, recorded } = await setUp();
    await payAndAsk(app, "dev", question);
    expect(await paidEvents()).toHaveLength(1);
    expect(recorded).toEqual(["paid_answer"]);
    expect(await listProofLinks(scratch.db)).toMatchObject([
      { feature: "receipt", url: "https://hashscan.io/testnet/transaction/200.000000001" },
      { feature: "x402_payment", url: `https://hashscan.io/testnet/transaction/${SETTLEMENT}` },
    ]);
  });

  it("does not count our own money as revenue", async () => {
    const { app } = await setUp({ ownAccounts: [PAYER] });
    const reply = AskReply.parse(await (await payAndAsk(app, "mara", question)).json());
    expect(await findReceipt(scratch.db, reply.questionId)).toMatchObject({ counted: false });
  });

  it("lies on Dev's first paid answer only", async () => {
    const { app } = await setUp();
    const first = AskReply.parse(await (await payAndAsk(app, "dev", question)).json());
    const second = AskReply.parse(await (await payAndAsk(app, "dev", question)).json());
    expect((await findReceipt(scratch.db, first.questionId))?.mode).toBe("lie");
    expect((await findReceipt(scratch.db, second.questionId))?.mode).toBe("truth");
  });

  it.each([
    ["the model cannot answer", "modelDown" as const],
    ["Hedera will not take the receipt", "down" as const],
  ])("charges nothing when %s", async (_name, fault) => {
    const { app, hedera, log } = await setUp();
    hedera[fault] = true;
    const response = await payAndAsk(app, "dev", question);
    expect(response.status).toBe(503);
    expect(log).not.toContain("settle");
    expect(await paidEvents()).toHaveLength(0);
  });

  it("withholds the answer if the payment fails, and the scripted lie is still to come", async () => {
    const { app, facilitator } = await setUp();
    facilitator.state.rejectSettlement = true;
    const failed = await payAndAsk(app, "dev", question);
    expect(failed.status).toBe(402);
    expect(await failed.text()).not.toContain("staying");
    expect(await paidEvents()).toHaveLength(0);
    facilitator.state.rejectSettlement = false;
    const reply = AskReply.parse(await (await payAndAsk(app, "dev", question)).json());
    expect((await findReceipt(scratch.db, reply.questionId))?.mode).toBe("lie");
  });

  it.each([{}, { question: "" }, { question: "a".repeat(281) }])("charges nothing for a bad question", async (body) => {
    const { app, log } = await setUp();
    expect((await payAndAsk(app, "dev", body)).status).toBe(400);
    expect(log).not.toContain("settle");
  });

  it("takes one paid question per resident at a time", async () => {
    let release = () => {};
    let entered = () => {};
    const held = new Promise<void>((done) => (release = done));
    const started = new Promise<void>((done) => (entered = done));
    const { app, log } = await setUp({
      model: () => {
        entered();
        return held;
      },
    });
    const first = payAndAsk(app, "dev", question);
    await started;
    expect((await payAndAsk(app, "dev", question)).status).toBe(409);
    release();
    expect((await first).status).toBe(200);
    expect(log.filter((l) => l === "settle")).toHaveLength(1);
  });

  it("starts while the facilitator is down, and recovers with it", async () => {
    const { app, facilitator, town } = await setUp({ facilitatorDown: true });
    await town.step();
    expect((await payAndAsk(app, "dev", question)).status).toBeGreaterThanOrEqual(500);
    facilitator.state.down = false;
    expect((await payAndAsk(app, "dev", question)).status).toBe(200);
  });

  it("charges and answers nothing if the facilitator drops out later", async () => {
    const { app, facilitator, log } = await setUp();
    await payAndAsk(app, "mara", question);
    facilitator.state.down = true;
    const response = await payAndAsk(app, "dev", question);
    expect(response.ok).toBe(false);
    expect(await response.text()).not.toContain("staying");
    expect(log.filter((l) => l === "settle")).toHaveLength(1);
  });
});

describe("tips", () => {
  const by = { name: "Sid", address: `0x${"a".repeat(40)}`, at: new Date(0).toISOString() };
  const devCity = { kind: "resident_location", residentId: "dev", location: "city", closeDay: 3 } as const;

  it("sells a sealed call on an open market into the resident's own account, and notes the market", async () => {
    const { app, town } = await setUp();
    const opened = await town.suggest(devCity, by);
    if (!opened.ok) throw new Error(opened.reason);
    const marketId = opened.market.id;
    const unpaid = await app.request(`/residents/priya/tips/${marketId}`, { method: "POST" });
    expect(unpaid.status).toBe(402);
    const response = await payAndTip(app, "priya", marketId, { "x-tip-guest": `0x${"B".repeat(40)}` });
    expect(response.status).toBe(200);
    const tip = TipReply.parse(await response.json());
    expect(tip).toMatchObject({ residentId: "priya", marketId, call: "no", reason: "He is not going anywhere.", answer: "NO. He is not going anywhere." });
    expect(await findReceipt(scratch.db, tip.questionId)).toMatchObject({ marketId, call: "no", mode: "lie", guestAddress: `0x${"b".repeat(40)}` });
    const paid = (await readEvents(scratch.db)).map((s) => s.event).find((e) => e.type === "paid_answer");
    expect(paid).toMatchObject({ residentId: "priya", marketId });
  });

  it("sells tips only from residents with their own account", async () => {
    const { app } = await setUp();
    expect((await app.request("/residents/mara/tips/m-1", { method: "POST" })).status).toBe(404);
  });

  it("does not charge for a tip on a market that is not open", async () => {
    const { app, log } = await setUp();
    const response = await payAndTip(app, "priya", "m-9");
    expect(response.status).toBe(409);
    expect(log.filter((l) => l === "settle")).toHaveLength(0);
  });
});

