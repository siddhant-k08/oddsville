import { describe, expect, it } from "vitest";
import { commitmentOf, makeSalt, receiptMessage, sha256 } from "./receipt";
import { toBaseUnits } from "./units";

const parts = { questionId: "q-1", mode: "lie" as const, answer: "I am staying.", salt: "a".repeat(32) };

describe("receipts", () => {
  it("commits to the question, the mode, the answer and the salt", () => {
    const commitment = commitmentOf(parts);
    expect(commitment).toBe(sha256(`oddsville-receipt-v1|q-1|lie|I am staying.|${"a".repeat(32)}`));
    expect(commitment).toMatch(/^[0-9a-f]{64}$/);
    for (const change of [{ mode: "truth" as const }, { answer: "I am leaving." }, { salt: "b".repeat(32) }, { questionId: "q-2" }]) {
      expect(commitmentOf({ ...parts, ...change })).not.toBe(commitment);
    }
  });

  it("makes a fresh salt each time", () => {
    expect(makeSalt()).toMatch(/^[0-9a-f]{32}$/);
    expect(makeSalt()).not.toBe(makeSalt());
  });

  it("publishes hashes only, never the words", () => {
    const body = receiptMessage({ questionId: "q-1", residentId: "dev", commitment: commitmentOf(parts), question: "Staying?" });
    expect(JSON.parse(body)).toEqual({
      v: 1,
      type: "receipt",
      questionId: "q-1",
      residentId: "dev",
      commitment: commitmentOf(parts),
      questionHash: sha256("Staying?"),
    });
    expect(body).not.toContain("Staying");
  });
});

describe("toBaseUnits", () => {
  it.each([
    ["0.10", "0.0.429274", "100000"],
    ["1", "0.0.429274", "1000000"],
    ["0.000001", "0.0.429274", "1"],
    ["0.1", "0.0.0", "10000000"],
  ])("turns %s of %s into %s", (price, asset, units) => {
    expect(toBaseUnits(price, asset)).toBe(units);
  });

  it.each([
    ["0", "0.0.429274"],
    ["-1", "0.0.429274"],
    ["0.0000001", "0.0.429274"],
    ["ten", "0.0.429274"],
    ["1", "0.0.12345"],
  ])("refuses %s of %s", (price, asset) => {
    expect(() => toBaseUnits(price, asset)).toThrow();
  });
});
