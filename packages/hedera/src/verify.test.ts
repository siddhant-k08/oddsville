import { describe, expect, it } from "vitest";
import { commitmentOf, receiptMessage } from "./receipt";
import { readMirror, verifyReceipt } from "./verify";

const parts = { questionId: "q-1", mode: "lie" as const, answer: "I am staying.", salt: "a".repeat(32) };
const commitment = commitmentOf(parts);
const receipt = { consensusTimestamp: "100.1", body: receiptMessage({ questionId: "q-1", residentId: "dev", commitment, question: "Staying?" }) };
const reveal = (patch: object = {}, consensusTimestamp = "200.5") => ({
  consensusTimestamp,
  body: JSON.stringify({ v: 1, events: [{ type: "receipt_revealed", id: "e-9", residentId: "dev", commitment, ...parts, ...patch }] }),
});

describe("verifyReceipt", () => {
  it("proves what was committed before the answer was given", () => {
    expect(verifyReceipt([receipt, reveal()], "q-1")).toEqual({
      ok: true,
      residentId: "dev",
      mode: "lie",
      answer: "I am staying.",
      committedAt: "100.1",
      revealedAt: "200.5",
    });
  });

  it.each<[string, { consensusTimestamp: string; body: string }[], RegExp]>([
    ["a changed answer", [receipt, reveal({ answer: "I am leaving." })], /does not match/],
    ["a relabelled lie", [receipt, reveal({ mode: "truth" })], /does not match/],
    ["no receipt", [reveal()], /no receipt/],
    ["no reveal yet", [receipt], /not revealed/],
    ["a receipt written after the reveal", [{ ...receipt, consensusTimestamp: "300.0" }, reveal()], /after/],
    ["noise only", [{ consensusTimestamp: "1.0", body: "hello" }], /no receipt/],
  ])("rejects %s", (_name, messages, reason) => {
    const result = verifyReceipt(messages, "q-1");
    expect(result.ok).toBe(false);
    expect(!result.ok && result.reason).toMatch(reason);
  });
});

describe("readMirror", () => {
  const part = (text: string, consensus_timestamp: string, number?: number) => ({
    consensus_timestamp,
    message: Buffer.from(text).toString("base64"),
    chunk_info: number ? { initial_transaction_id: { transaction_valid_start: "50.1" }, number, total: 2 } : null,
  });

  it("decodes messages and joins the chunks of long ones", () => {
    expect(readMirror([part("one", "1.0"), part("lo", "2.1", 2), part("hel", "2.0", 1)])).toEqual([
      { consensusTimestamp: "1.0", body: "one" },
      { consensusTimestamp: "2.1", body: "hello" },
    ]);
  });
});
