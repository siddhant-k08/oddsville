import { findReceipt, insertReceipt, judgeTips, settleReceipt } from "@oddsville/db";
import { createScratchDb, type ScratchDb } from "@oddsville/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createRefunder, GUEST_REFUND } from "./refunder";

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

const DEMO = "0.0.71";
const guest = `0x${"c".repeat(40)}` as const;
const tip = (questionId: string, extra: Record<string, unknown> = {}) => ({
  questionId,
  residentId: "priya",
  question: "Tip on m-1",
  mode: "truth" as const,
  answer: "YES. He packed.",
  salt: "a".repeat(32),
  commitment: "b".repeat(64),
  asset: "0.0.429274",
  amount: "100000",
  askedDay: 1,
  marketId: "m-1",
  call: "yes" as const,
  ...extra,
});

async function sold(questionId: string, payer: string, verdict: "right" | "wrong" | "void", extra: Record<string, unknown> = {}) {
  await insertReceipt(scratch.db, tip(questionId, extra));
  await settleReceipt(scratch.db, questionId, { payer, paymentTransaction: `pay-${questionId}`, counted: payer !== DEMO });
  await judgeTips(scratch.db, [{ questionId, verdict }]);
}

function setUp() {
  const usdc: { residentId: string; to: string; amount: bigint }[] = [];
  const odd: { address: string; amount: bigint }[] = [];
  const recorded: unknown[] = [];
  const refunder = createRefunder({
    db: scratch.db,
    town: { recordTipRefund: async (r) => (recorded.push(r), []) },
    demoPayer: DEMO,
    refundUsdc: async (residentId, to, amount) => (usdc.push({ residentId, to, amount }), `0.0.5@${usdc.length}.1`),
    refundOdd: async (address, amount) => (odd.push({ address, amount }), `0x${"d".repeat(64)}`),
    log: () => {},
  });
  return { refunder, usdc, odd, recorded };
}

describe("tip refunds", () => {
  it("refunds an outside buyer in USDC from the resident's own account, once, and puts it on Hedera", async () => {
    await sold("t-1", "0.0.900", "wrong");
    await sold("t-2", "0.0.901", "right");
    const { refunder, usdc, recorded } = setUp();
    await refunder.run();
    await refunder.run();
    expect(usdc).toEqual([{ residentId: "priya", to: "0.0.900", amount: 100000n }]);
    expect(recorded).toEqual([{ questionId: "t-1", residentId: "priya", marketId: "m-1", to: "0.0.900", amount: "100000", asset: "0.0.429274", ref: "0.0.5@1.1" }]);
    expect((await findReceipt(scratch.db, "t-1"))?.refundRef).toBe("0.0.5@1.1");
  });

  it("refunds a web visitor's tip in ODD to their guest wallet, never to our own demo wallet", async () => {
    await sold("t-3", DEMO, "void", { guestAddress: guest });
    await sold("t-4", DEMO, "wrong");
    const { refunder, usdc, odd, recorded } = setUp();
    await refunder.run();
    expect(odd).toEqual([{ address: guest, amount: GUEST_REFUND }]);
    expect(usdc).toEqual([]);
    expect(recorded).toHaveLength(1);
    expect((await findReceipt(scratch.db, "t-4"))?.refundRef).toBe("none: paid by the town");
  });

  it("tries again later when a refund fails", async () => {
    await sold("t-5", "0.0.900", "wrong");
    let fail = true;
    const recorded: unknown[] = [];
    const refunder = createRefunder({
      db: scratch.db,
      town: { recordTipRefund: async (r) => (recorded.push(r), []) },
      refundUsdc: async () => {
        if (fail) throw new Error("BUSY");
        return "0.0.5@9.9";
      },
      log: () => {},
    });
    await refunder.run();
    expect(recorded).toHaveLength(0);
    fail = false;
    await refunder.run();
    expect(recorded).toHaveLength(1);
  });
});
