import { hashscanTransaction } from "@oddsville/hedera";
import { AskReply, DemoAskRequest, type DemoAskReply } from "@oddsville/shared";
import { x402Client } from "@x402/core/client";
import { decodePaymentResponseHeader } from "@x402/core/http";
import { wrapFetchWithPayment } from "@x402/fetch";
import { createClientHederaSigner, PrivateKey } from "@x402/hedera";
import { ExactHederaScheme } from "@x402/hedera/exact/client";
import { Hono, type Context } from "hono";

/** Sends one question and pays for it. */
export type Pay = (residentId: string, question: string) => Promise<Response>;

type Wallet = {
  accountId: string;
  privateKey: string;
  baseUrl: string;
  /** The only asset it will pay in, and the most it will pay for one question. */
  asset: string;
  maxAmount: string;
};

const NETWORK = "hedera:testnet";

/** An x402 client that pays from one Hedera account, within a fixed allowance. */
export function hederaPayer({ accountId, privateKey, baseUrl, asset, maxAmount }: Wallet): Pay {
  const signer = createClientHederaSigner(accountId, PrivateKey.fromStringECDSA(privateKey), { network: NETWORK });
  const client = new x402Client()
    .register("hedera:*", new ExactHederaScheme(signer))
    .setSpendControls({ allowedAssets: [{ network: NETWORK, asset, maxAmountPerPayment: maxAmount }] });
  const payingFetch = wrapFetchWithPayment(fetch, client);
  return (residentId, question) =>
    payingFetch(`${baseUrl}/residents/${residentId}/ask`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ question }),
      signal: AbortSignal.timeout(150_000),
    });
}

/** Our proxy appends the real address last; anything before it is the visitor's own claim. */
export const visitorOf = (c: Context) => c.req.header("x-forwarded-for")?.split(",").at(-1)?.trim() || "local";

type Options = {
  has: (residentId: string) => boolean;
  pay: Pay;
  allow: (visitor: string) => boolean;
  log: (message: string) => void;
};

/** `POST /demo/ask` lets a visitor without a wallet ask, paid from our own demo account. */
export function demoRoutes({ has, pay, allow, log }: Options) {
  const app = new Hono();
  app.post("/demo/ask", async (c) => {
    const body = DemoAskRequest.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "send a residentId and a question of at most 280 characters" }, 400);
    if (!has(body.data.residentId)) return c.json({ error: "no such resident" }, 404);
    if (!allow(visitorOf(c))) return c.json({ error: "the demo wallet is resting, try again later" }, 429);
    try {
      const response = await pay(body.data.residentId, body.data.question);
      if (response.status === 409 || response.status === 503) {
        return c.json({ error: "the resident cannot answer right now, try again" }, response.status);
      }
      const header = response.headers.get("payment-response");
      if (!response.ok || !header) {
        log(`demo payment did not go through: ${response.status}`);
        return c.json({ error: "the payment did not go through" }, 502);
      }
      const { transaction } = decodePaymentResponseHeader(header);
      const reply: DemoAskReply = {
        ...AskReply.parse(await response.json()),
        payment: { transaction, url: hashscanTransaction(transaction) },
      };
      return c.json(reply);
    } catch (error) {
      log(`demo payment failed: ${error instanceof Error ? error.message : String(error)}`);
      return c.json({ error: "the payment did not go through" }, 502);
    }
  });
  return app;
}
