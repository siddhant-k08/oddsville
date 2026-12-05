import { hashscanTransaction } from "@oddsville/hedera";
import { AskReply, DemoAskRequest, DemoTipRequest, TipReply, type DemoAskReply, type DemoTipReply } from "@oddsville/shared";
import { x402Client } from "@x402/core/client";
import { decodePaymentRequiredHeader, decodePaymentResponseHeader } from "@x402/core/http";
import { wrapFetchWithPayment } from "@x402/fetch";
import { createClientHederaSigner, PrivateKey } from "@x402/hedera";
import { ExactHederaScheme } from "@x402/hedera/exact/client";
import { Hono, type Context } from "hono";

/** Sends one question and pays for it. */
export type Pay = (residentId: string, question: string) => Promise<Response>;
/** Buys one tip and pays for it; a guest wallet, if given, takes any refund in ODD. */
export type PayTip = (residentId: string, marketId: string, guest?: string) => Promise<Response>;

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
export function hederaPayer({ accountId, privateKey, baseUrl, asset, maxAmount }: Wallet): Pay & { tip: PayTip } {
  const signer = createClientHederaSigner(accountId, PrivateKey.fromStringECDSA(privateKey), { network: NETWORK });
  const client = new x402Client()
    .register("hedera:*", new ExactHederaScheme(signer))
    .setSpendControls({ allowedAssets: [{ network: NETWORK, asset, maxAmountPerPayment: maxAmount }] });
  const payingFetch = wrapFetchWithPayment(fetch, client);
  const ask: Pay = (residentId, question) =>
    payingFetch(`${baseUrl}/residents/${residentId}/ask`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ question }),
      signal: AbortSignal.timeout(150_000),
    });
  const tip: PayTip = (residentId, marketId, guest) =>
    payingFetch(`${baseUrl}/residents/${residentId}/tips/${encodeURIComponent(marketId)}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(guest ? { "x-tip-guest": guest } : {}) },
      body: "{}",
      signal: AbortSignal.timeout(150_000),
    });
  return Object.assign(ask, { tip });
}

/** The most the broker pays a partner for one request: 0.25 test USDC or 0.5 test HBAR. */
export const PARTNER_LIMITS = [
  { asset: "0.0.429274", max: "250000" },
  { asset: "0.0.0", max: "50000000" },
] as const;

/**
 * Pays another team's x402 endpoint from one Hedera account. It reads the price first and refuses anything over
 * the limits or in another asset, so a partner can never charge more than the broker agreed to.
 */
export function partnerPayer({ accountId, privateKey }: { accountId: string; privateKey: string }) {
  const signer = createClientHederaSigner(accountId, PrivateKey.fromStringECDSA(privateKey), { network: NETWORK });
  const client = new x402Client()
    .register("hedera:*", new ExactHederaScheme(signer))
    .setSpendControls({ allowedAssets: PARTNER_LIMITS.map(({ asset, max }) => ({ network: NETWORK, asset, maxAmountPerPayment: max })) });
  const payingFetch = wrapFetchWithPayment(fetch, client);
  return async (partner: { url: string; method: "GET" | "POST"; body?: unknown }) => {
    const init: RequestInit = {
      method: partner.method,
      ...(partner.method === "POST" ? { headers: { "content-type": "application/json" }, body: JSON.stringify(partner.body ?? {}) } : {}),
    };
    const quote = await fetch(partner.url, { ...init, signal: AbortSignal.timeout(60_000) });
    const offer = quote.headers.get("payment-required");
    if (quote.status !== 402 || !offer) throw new Error(`no x402 price from ${partner.url} (${quote.status})`);
    const terms = decodePaymentRequiredHeader(offer).accepts.find((a) => a.network === NETWORK);
    const limit = PARTNER_LIMITS.find((l) => l.asset === terms?.asset);
    if (!terms || !limit || BigInt(terms.amount) > BigInt(limit.max)) throw new Error(`${partner.url} asks for more than the broker pays`);
    const response = await payingFetch(partner.url, { ...init, signal: AbortSignal.timeout(150_000) });
    return { response, amount: terms.amount, asset: terms.asset };
  };
}

/** Our proxy appends the real address last; anything before it is the visitor's own claim. */
export const visitorOf = (c: Context) => c.req.header("x-forwarded-for")?.split(",").at(-1)?.trim() || "local";

type Options = {
  has: (residentId: string) => boolean;
  pay: Pay & { tip?: PayTip };
  /** The visitor's guest wallet, from their token, if they have one. */
  guestOf?: (token: string) => Promise<string | undefined>;
  allow: (visitor: string) => boolean;
  log: (message: string) => void;
};

/** `POST /demo/ask` lets a visitor without a wallet ask, paid from our own demo account. */
export function demoRoutes({ has, pay, guestOf, allow, log }: Options) {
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
  // A tip bought in the web app: paid from our demo wallet, refunded in ODD to the visitor's guest wallet.
  app.post("/demo/tip", async (c) => {
    const body = DemoTipRequest.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "send a residentId and a marketId" }, 400);
    if (!pay.tip || !guestOf) return c.json({ error: "tips are not sold here" }, 404);
    if (!has(body.data.residentId)) return c.json({ error: "no such resident" }, 404);
    const guest = await guestOf(c.req.header("x-guest-token") ?? "");
    if (!guest) return c.json({ error: "Get your test money first: a wrong tip is refunded to your wallet." }, 401);
    if (!allow(visitorOf(c))) return c.json({ error: "the demo wallet is resting, try again later" }, 429);
    try {
      const response = await pay.tip(body.data.residentId, body.data.marketId, guest);
      if (response.status === 409 || response.status === 503) {
        const { error } = (await response.json().catch(() => ({}))) as { error?: string };
        return c.json({ error: error ?? "the resident cannot give a tip right now, try again" }, response.status);
      }
      const header = response.headers.get("payment-response");
      if (!response.ok || !header) {
        log(`demo tip payment did not go through: ${response.status}`);
        return c.json({ error: "the payment did not go through" }, 502);
      }
      const { transaction } = decodePaymentResponseHeader(header);
      const reply: DemoTipReply = { ...TipReply.parse(await response.json()), payment: { transaction, url: hashscanTransaction(transaction) } };
      return c.json(reply);
    } catch (error) {
      log(`demo tip failed: ${error instanceof Error ? error.message : String(error)}`);
      return c.json({ error: "the payment did not go through" }, 502);
    }
  });
  return app;
}
