import type { Movement } from "@oddsville/db";
import { encodePaymentResponseHeader } from "@x402/core/http";
import { describe, expect, it } from "vitest";
import { createPartnerBuyer, partnersFrom } from "./buyer";

describe("buying from other teams' agents", () => {
  it("reads the list, and ignores a broken one", () => {
    expect(partnersFrom('[{"name":"Atlas","url":"https://atlas.example/x402/weather"}]')).toEqual([{ name: "Atlas", url: "https://atlas.example/x402/weather", method: "GET" }]);
    expect(partnersFrom("not json")).toEqual([]);
    expect(partnersFrom(undefined)).toEqual([]);
  });

  it("buys from one partner at a time, in turn, books it as a cost and remembers what it learned", async () => {
    let clock = 0;
    const books: Omit<Movement, "agent">[] = [];
    const notes: string[] = [];
    const paid = encodePaymentResponseHeader({ success: true, transaction: "0.0.7@1.2", network: "hedera:testnet" });
    const buyer = createPartnerBuyer({
      partners: partnersFrom('[{"name":"Atlas","url":"https://a.example"},{"name":"Bolt","url":"https://b.example"}]'),
      pay: async (p) => ({ response: new Response(`{"from":"${p.name}"}`, { headers: { "payment-response": paid } }), amount: "50000", asset: "0.0.429274" }),
      book: async (m) => void books.push(m),
      remember: async (n) => void notes.push(n),
      log: () => {},
      everyMs: 1000,
      now: () => clock,
    });
    await buyer.run();
    await buyer.run();
    clock = 1000;
    await buyer.run();
    expect(books.map((b) => [b.item, b.counterparty, b.amount, b.ref])).toEqual([
      ["data_purchase", "Atlas", "50000", "0.0.7@1.2"],
      ["data_purchase", "Bolt", "50000", "0.0.7@1.2"],
    ]);
    expect(notes[0]).toContain("Atlas");
  });
});
