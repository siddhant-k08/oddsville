import { insertReceipt, judgeTips, markRefunded, markRevealed, settleReceipt } from "@oddsville/db";
import { createScratchDb, type ScratchDb } from "@oddsville/db/testing";
import { commitmentOf } from "@oddsville/hedera";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { reckoning } from "./reckoning";

let scratch: ScratchDb;
beforeAll(async () => {
  scratch = await createScratchDb();
});
afterAll(async () => {
  await scratch.drop();
});

describe("the Reckoning page", () => {
  it("lists opened answers and tips with their proof, and leaves out unpaid and sealed ones", async () => {
    const parts = { questionId: "t-1", mode: "lie" as const, answer: "NO. Staying.", salt: "e".repeat(32) };
    const base = { residentId: "dev", question: "Tip on m-1", asset: "0.0.429274", amount: "100000", askedDay: 1 };
    await insertReceipt(scratch.db, { ...base, ...parts, commitment: commitmentOf(parts), marketId: "m-1", call: "no" });
    await insertReceipt(scratch.db, { ...base, ...parts, questionId: "t-2", commitment: "0".repeat(64) });
    await insertReceipt(scratch.db, { ...base, ...parts, questionId: "t-3", commitment: "0".repeat(64) });
    for (const id of ["t-1", "t-3"]) await settleReceipt(scratch.db, id, { payer: "0.0.9", paymentTransaction: id, counted: true });
    await judgeTips(scratch.db, [{ questionId: "t-1", verdict: "wrong" }]);
    await markRefunded(scratch.db, "t-1", "0.0.11732867@1.2");
    await markRevealed(scratch.db, ["t-1", "t-2"]);
    const page = await reckoning(scratch.db, [], { dev: "Dev" });
    expect(page.revealed).toMatchObject([
      { id: "t-1", name: "Dev", kind: "tip", mode: "lie", verdict: "wrong", hashMatches: true, paidFromOutside: true, refund: "https://hashscan.io/testnet/transaction/0.0.11732867@1.2" },
    ]);
    expect(page.tipsters).toEqual([{ residentId: "dev", name: "Dev", sold: 1, right: 0, wrong: 1, refunded: 1 }]);
  });
});
