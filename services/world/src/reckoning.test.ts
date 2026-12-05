import { findReceipt, insertReceipt, readEvents, settleReceipt } from "@oddsville/db";
import { createScratchDb, type ScratchDb } from "@oddsville/db/testing";
import { heroScenario, TICKS_PER_DAY } from "@oddsville/engine";
import { commitmentOf } from "@oddsville/hedera";
import type { WorldEvent } from "@oddsville/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fakeBrain } from "./testing/fake";
import { openTown, type Town } from "./town";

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

const hero = heroScenario();
const { scenario } = hero;
/** Without chance trips, so each test knows what the town will do; trips are tested in the engine. */
const config = { ...hero.config, drivers: hero.config.drivers?.filter((d) => d.kind !== "trips") };
const TO_EIGHT = 12;
const END_OF_DAY_3 = 3 * TICKS_PER_DAY - 36;

const editor = () =>
  fakeBrain(({ prompt }) =>
    prompt.includes("Questions you may open") ? '{"pick":0,"headline":"Dough and doubt"}' : '{"actions":[]}',
  );
/** Simulating every edition is slow for a test; the pricer itself is tested in the engine. */
const price = () => 0.64;

async function open(fake = editor(), news: WorldEvent[] = []) {
  return openTown({ db: scratch.db, config, brain: fake.brain, gazette: scenario, price, onNews: (events) => news.push(...events) });
}

async function steps(town: Town, count: number) {
  for (let i = 0; i < count; i++) {
    await town.step();
    await town.idle();
  }
}

const events = async () => (await readEvents(scratch.db)).map((s) => s.event);

async function paidAnswer(questionId: string, residentId: string, settled = true, askedDay = 1) {
  const parts = { questionId, mode: "lie" as const, answer: "I am staying put.", salt: "c".repeat(32) };
  await insertReceipt(scratch.db, { ...parts, askedDay, residentId, question: "Staying?", commitment: commitmentOf(parts), asset: "0.0.429274", amount: "100000" });
  if (settled) await settleReceipt(scratch.db, questionId, { payer: "0.0.9", paymentTransaction: "tx", counted: true });
}

describe("the Gazette", () => {
  it("opens the seeded bakery market on the first morning, at the town's odds in the editor's words", async () => {
    const news: WorldEvent[] = [];
    const town = await open(editor(), news);
    await steps(town, TO_EIGHT);
    expect(town.view().markets).toMatchObject([
      { id: "m-1", headline: "Dough and doubt", openingProbability: 0.64, closeDay: 3, subjects: ["mara", "dev"] },
    ]);
    expect(news).toMatchObject([{ type: "market_opened" }]);
    expect((await events()).filter((e) => e.type === "market_opened")).toHaveLength(1);
  });

  it("opens the seeded market with its own headline when no model answers", async () => {
    const town = await open(fakeBrain(() => "nonsense"));
    await steps(town, TO_EIGHT);
    expect(town.view().markets).toMatchObject([{ headline: scenario.openingMarket?.headline, openingProbability: 0.64 }]);
  });

  it("opens further markets later, never two on one thing", async () => {
    const town = await open();
    await steps(town, TO_EIGHT + 24);
    const kinds = town.view().markets.map((m) => JSON.stringify(m.condition));
    expect(town.view().markets[1]?.openingProbability).toBe(0.64);
    expect(kinds.length).toBeGreaterThan(1);
    expect(new Set(kinds).size).toBe(kinds.length);
  });
});

describe("answers nobody is betting on", () => {
  const revealedOn = async (questionId: string) =>
    (await events()).find((e) => e.type === "receipt_revealed" && e.questionId === questionId)?.day;

  it("are opened at the end of the following day", async () => {
    const town = await openTown({ db: scratch.db, config, brain: fakeBrain().brain });
    await paidAnswer("q-wren", "wren");
    await steps(town, TICKS_PER_DAY - 36); // to the start of day 2
    expect(await revealedOn("q-wren")).toBeUndefined();
    await steps(town, TICKS_PER_DAY);
    expect(await revealedOn("q-wren")).toBe(3);
  });

  it("wait for a market that was already running about the resident", async () => {
    const town = await open();
    await steps(town, TO_EIGHT);
    await paidAnswer("q-dev", "dev");
    await steps(town, 2 * TICKS_PER_DAY); // into day 3, while the bakery is still open
    expect(await revealedOn("q-dev")).toBeUndefined();
  });
});

describe("the Reckoning", () => {
  it("opens tips once their own market resolves, and judges each call by code", async () => {
    const town = await open();
    await steps(town, TO_EIGHT);
    const tip = async (questionId: string, residentId: string, call: "yes" | "no") => {
      const parts = { questionId, mode: "truth" as const, answer: `${call.toUpperCase()}. Because.`, salt: "d".repeat(32) };
      await insertReceipt(scratch.db, { ...parts, askedDay: 1, residentId, question: "Tip on m-1", commitment: commitmentOf(parts), asset: "0.0.429274", amount: "100000", marketId: "m-1", call });
      await settleReceipt(scratch.db, questionId, { payer: "0.0.9", paymentTransaction: questionId, counted: true });
    };
    await tip("t-yes", "priya", "yes");
    await tip("t-no", "wren", "no");
    await steps(town, END_OF_DAY_3 - TO_EIGHT);
    const outcome = town.view().markets.find((m) => m.id === "m-1")?.outcome;
    expect(outcome).toBeDefined();
    const all = await events();
    expect(all.filter((e) => e.type === "receipt_revealed").map((e) => e.type === "receipt_revealed" && e.questionId)).toEqual(
      expect.arrayContaining(["t-yes", "t-no"]),
    );
    expect((await findReceipt(scratch.db, "t-yes"))?.verdict).toBe(outcome === "yes" ? "right" : "wrong");
    expect((await findReceipt(scratch.db, "t-no"))?.verdict).toBe(outcome === "no" ? "right" : "wrong");
  });

  it("resolves the bakery market by code and opens the receipts of those it was about", async () => {
    const town = await open();
    await steps(town, TO_EIGHT);
    await paidAnswer("q-dev", "dev");
    await paidAnswer("q-unpaid", "dev", false);
    await paidAnswer("q-wren", "wren");
    await steps(town, END_OF_DAY_3 - TO_EIGHT);

    const all = await events();
    expect(all).toContainEqual(expect.objectContaining({ type: "market_resolved", marketId: "m-1", outcome: "yes" }));
    const reveals = all.flatMap((e) => (e.type === "receipt_revealed" ? [e] : []));
    const revealed = reveals.filter((e) => e.questionId === "q-dev");
    expect(revealed).toHaveLength(1);
    // The market open when Dev answered kept the seal until it resolved.
    expect(revealed[0]?.day).toBe(4);
    expect(reveals.map((e) => e.questionId)).not.toContain("q-unpaid");
    for (const reveal of reveals) expect(commitmentOf(reveal)).toBe(reveal.commitment);
    expect((await findReceipt(scratch.db, "q-dev"))?.revealedAt).toBeInstanceOf(Date);
    expect((await findReceipt(scratch.db, "q-unpaid"))?.revealedAt).toBeNull();
  });
});
