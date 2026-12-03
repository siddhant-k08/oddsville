import { findReceipt, listProofLinks, readEvents } from "@oddsville/db";
import { createScratchDb, type ScratchDb } from "@oddsville/db/testing";
import { heroScenario } from "@oddsville/engine";
import { commitmentOf, type Submit } from "@oddsville/hedera";
import { AskReply } from "@oddsville/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fakeBrain } from "../testing/fake";
import { fakeFacilitator, PAYER, payAndAsk, SETTLEMENT } from "../testing/x402";
import { openTown } from "../town";
import { createDesk } from "./desk";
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

type SetUp = { model?: () => Promise<void>; ownAccounts?: string[]; facilitatorDown?: boolean };

async function setUp({ model, ownAccounts = [], facilitatorDown = false }: SetUp = {}) {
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
    const lie = JSON.stringify(jsonSchema).includes('"enum":["lie"]');
    return JSON.stringify(lie ? { mode: "lie", text: "I am staying put." } : { mode: "truth", text: "Honestly, yes." });
  });
  const town = await openTown({ db: scratch.db, config, brain: fake.brain });
  const facilitator = fakeFacilitator(log, facilitatorDown);
  const recorded: string[] = [];
  const desk = createDesk({ db: scratch.db, town, scenario, submit, receiptsTopic: RECEIPTS, ownAccounts, ...price });
  const app = askRoutes({
    desk,
    town,
    facilitator: facilitator.client,
    payTo: "0.0.100",
    ...price,
    onRecorded: (events) => recorded.push(...events.map((e) => e.type)),
  });
  return { app, town, facilitator, hedera, log, sent, recorded, fake };
}

const question = { question: "Are you staying at the bakery?" };
const paidEvents = async () => (await readEvents(scratch.db)).filter((s) => s.event.type === "paid_answer");

describe("paid questions", () => {
  it("asks for payment first, naming the price and the receiver", async () => {
    const { app, fake } = await setUp();
    const response = await app.request("/residents/dev/ask", { method: "POST" });
    expect(response.status).toBe(402);
    const required = JSON.parse(Buffer.from(response.headers.get("payment-required") ?? "", "base64").toString());
    expect(required.accepts[0]).toMatchObject({ scheme: "exact", network: "hedera:testnet", asset: price.asset, amount: price.amount, payTo: "0.0.100" });
    expect(fake.provider.requests).toHaveLength(0);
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
