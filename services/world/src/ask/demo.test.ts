import { AskReply, DemoAskReply } from "@oddsville/shared";
import { encodePaymentResponseHeader } from "@x402/core/http";
import { describe, expect, it } from "vitest";
import { demoRoutes } from "./demo";
import { createRateLimit } from "./limit";

const reply: AskReply = {
  questionId: "q-1",
  residentId: "dev",
  answer: "I am staying.",
  commitment: "a".repeat(64),
  receipt: { topicId: "0.0.2", sequenceNumber: 1, consensusTimestamp: "1.2", url: "https://hashscan.io/testnet/transaction/1.2" },
};
const settled = encodePaymentResponseHeader({ success: true, transaction: "0.0.7@1.2", network: "hedera:testnet" });

function setUp(response = () => new Response(JSON.stringify(reply), { headers: { "payment-response": settled } })) {
  const asked: string[] = [];
  const app = demoRoutes({
    has: (id) => id === "dev",
    pay: async (residentId, question) => {
      asked.push(`${residentId}: ${question}`);
      return response();
    },
    allow: createRateLimit({ perVisitor: 2, overall: 10, windowMs: 60_000 }),
    log: () => {},
  });
  const ask = (body: unknown, visitor = "1.1.1.1") =>
    app.request("/demo/ask", { method: "POST", headers: { "x-forwarded-for": visitor }, body: JSON.stringify(body) });
  return { ask, asked };
}

const body = { residentId: "dev", question: "Staying?" };

describe("demo payer route", () => {
  it("pays for the visitor and shows the payment link", async () => {
    const { ask, asked } = setUp();
    const response = await ask(body);
    expect(response.status).toBe(200);
    expect(DemoAskReply.parse(await response.json())).toEqual({
      ...reply,
      payment: { transaction: "0.0.7@1.2", url: "https://hashscan.io/testnet/transaction/0.0.7@1.2" },
    });
    expect(asked).toEqual(["dev: Staying?"]);
  });

  it("limits how often one visitor can spend our money", async () => {
    const { ask, asked } = setUp();
    await ask(body);
    await ask(body);
    expect((await ask(body)).status).toBe(429);
    expect((await ask(body, "2.2.2.2")).status).toBe(200);
    expect(asked).toHaveLength(3);
  });

  it("is not fooled by a visitor naming themselves", async () => {
    const { ask } = setUp();
    // The last address is the one our proxy added.
    await ask(body, "9.9.9.1, 1.1.1.1");
    await ask(body, "9.9.9.2, 1.1.1.1");
    expect((await ask(body, "9.9.9.3, 1.1.1.1")).status).toBe(429);
  });

  it.each([
    [{ residentId: "ghost", question: "Hi?" }, 404],
    [{ residentId: "dev", question: "" }, 400],
  ])("spends nothing on %j", async (bad, status) => {
    const { ask, asked } = setUp();
    expect((await ask(bad)).status).toBe(status);
    expect(asked).toHaveLength(0);
  });

  it.each([
    [() => new Response("{}", { status: 503 }), 503],
    [() => new Response("{}", { status: 409 }), 409],
    [() => new Response("{}", { status: 402 }), 502],
    [() => new Response(JSON.stringify(reply)), 502],
  ])("reports a question that did not go through", async (response, status) => {
    expect((await setUp(response).ask(body)).status).toBe(status);
  });

  it("reports a payment that could not be made", async () => {
    const { ask } = setUp(() => {
      throw new Error("no funds");
    });
    expect((await ask(body)).status).toBe(502);
  });
});
