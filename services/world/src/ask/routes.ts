import type { WorldEvent } from "@oddsville/shared";
import { AskRequest } from "@oddsville/shared";
import { decodePaymentResponseHeader, decodePaymentSignatureHeader } from "@x402/core/http";
import { x402ResourceServer, type FacilitatorClient } from "@x402/core/server";
import { ExactHederaScheme } from "@x402/hedera/exact/server";
import { paymentMiddleware } from "@x402/hono";
import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import type { Town } from "../town";
import { TipRefused, type Desk } from "./desk";

const NETWORK = "hedera:testnet";

type Options = {
  desk: Desk;
  town: Pick<Town, "has">;
  facilitator: FacilitatorClient;
  payTo: string;
  /** A resident's own Hedera account, where they have one; the rest are paid to `payTo`. */
  accounts?: Record<string, string>;
  asset: string;
  amount: string;
  onRecorded: (events: WorldEvent[]) => void;
  log?: (message: string) => void;
};

const describeError = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * `POST /residents/:id/ask` behind x402. The order is: payment verified, resident decides,
 * receipt reaches consensus, payment settles, answer returned. Any failure charges nothing.
 */
export function askRoutes({ desk, town, facilitator, payTo, accounts = {}, asset, amount, onRecorded, log = () => {} }: Options) {
  const resourceServer = new x402ResourceServer(facilitator).register("hedera:*", new ExactHederaScheme());
  const traderFor = (residentId: string) => (desk.broker?.residentId === residentId ? desk.broker : undefined);
  /** Who is paid, and how much, for a question to this resident. */
  async function terms(path: string) {
    const residentId = path.split("/")[2] ?? "";
    const trader = traderFor(residentId);
    return trader ? { payTo: trader.accountId, amount: (await trader.quote()).amount } : { payTo: accounts[residentId] ?? payTo, amount };
  }
  const accepts = {
    scheme: "exact",
    network: NETWORK,
    payTo: async ({ path }: { path: string }) => (await terms(path)).payTo,
    price: async ({ path }: { path: string }) => ({ asset, amount: (await terms(path)).amount }),
    maxTimeoutSeconds: 120,
  } as const;
  const payment = paymentMiddleware(
    {
      "POST /residents/:id/ask": {
        accepts,
        description: "Ask an Oddsville resident one question. They may tell the truth, lie or refuse.",
        mimeType: "application/json",
      },
      "POST /residents/:id/tips/:marketId": {
        accepts,
        description:
          "Buy an Oddsville resident's YES or NO call on one open market. It is sealed on Hedera first; if the call is wrong, the price is refunded to you.",
        mimeType: "application/json",
      },
    },
    resourceServer,
  );

  const app = new Hono<{ Variables: { questionId: string } }>();

  const guard = createMiddleware<{ Variables: { questionId: string } }>(async (c, next) => {
    const residentId = c.req.param("id") ?? "";
    if (c.req.method !== "POST") return next();
    if (!town.has(residentId)) return c.json({ error: "no such resident" }, 404);
    // A tip is refunded from the seller's own account, so only residents with one sell tips.
    if (c.req.path.includes("/tips/") && !accounts[residentId] && !traderFor(residentId)) {
      return c.json({ error: "this resident does not sell tips" }, 404);
    }
    if ((await traderFor(residentId)?.quote())?.quiet) {
      return c.json({ error: "this resident has nothing to sell right now" }, 503);
    }
    if (!(c.req.header("payment-signature") ?? c.req.header("x-payment"))) return next();
    if (!desk.claim(residentId)) return c.json({ error: "this resident is answering someone else, try again" }, 409);
    try {
      await next();
      const header = c.res.headers.get("payment-response");
      const questionId = c.get("questionId");
      if (c.res.status !== 200 || !header || !questionId) return;
      const settlement = decodePaymentResponseHeader(header);
      // The money has moved: the payer gets the answer even if noting it fails.
      if (settlement.success) {
        await desk.settled(questionId, settlement).then(onRecorded, (error: unknown) => {
          log(`could not record settlement ${settlement.transaction}: ${describeError(error)}`);
        });
      }
    } finally {
      desk.release(residentId);
    }
  });
  for (const path of ["/residents/:id/ask", "/residents/:id/tips/:marketId"]) {
    app.use(path, guard);
    app.use(path, payment);
  }

  app.post("/residents/:id/ask", async (c) => {
    const body = AskRequest.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "send {\"question\": \"...\"}, at most 280 characters" }, 400);
    try {
      // The facilitator has already checked this amount against the price asked.
      const header = c.req.header("payment-signature") ?? c.req.header("x-payment") ?? "";
      const paid = decodePaymentSignatureHeader(header).accepted.amount;
      const reply = await desk.prepare(c.req.param("id"), body.data.question, paid);
      c.set("questionId", reply.questionId);
      return c.json(reply);
    } catch (error) {
      log(`paid question failed: ${describeError(error)}`);
      return c.json({ error: "the resident cannot answer right now, you have not been charged" }, 503);
    }
  });

  app.post("/residents/:id/tips/:marketId", async (c) => {
    try {
      const header = c.req.header("payment-signature") ?? c.req.header("x-payment") ?? "";
      const paid = decodePaymentSignatureHeader(header).accepted.amount;
      // Only our own demo wallet's tips are refunded to a guest wallet; anyone else is refunded where they paid from.
      const guest = c.req.header("x-tip-guest")?.toLowerCase();
      const reply = await desk.prepareTip(c.req.param("id"), c.req.param("marketId"), paid, guest && /^0x[0-9a-f]{40}$/.test(guest) ? guest : undefined);
      c.set("questionId", reply.questionId);
      return c.json(reply);
    } catch (error) {
      if (error instanceof TipRefused) return c.json({ error: `${error.message}, you have not been charged` }, 409);
      log(`tip failed: ${describeError(error)}`);
      return c.json({ error: "the resident cannot give a tip right now, you have not been charged" }, 503);
    }
  });

  return app;
}
