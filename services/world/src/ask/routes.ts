import type { WorldEvent } from "@oddsville/shared";
import { AskRequest } from "@oddsville/shared";
import { decodePaymentResponseHeader, decodePaymentSignatureHeader } from "@x402/core/http";
import { x402ResourceServer, type FacilitatorClient } from "@x402/core/server";
import { ExactHederaScheme } from "@x402/hedera/exact/server";
import { paymentMiddleware } from "@x402/hono";
import { Hono } from "hono";
import type { Town } from "../town";
import type { Desk } from "./desk";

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
  const payment = paymentMiddleware(
    {
      "POST /residents/:id/ask": {
        accepts: {
          scheme: "exact",
          network: NETWORK,
          payTo: async ({ path }) => (await terms(path)).payTo,
          price: async ({ path }) => ({ asset, amount: (await terms(path)).amount }),
          maxTimeoutSeconds: 120,
        },
        description: "Ask an Oddsville resident one question. They may tell the truth, lie or refuse.",
        mimeType: "application/json",
      },
    },
    resourceServer,
  );

  const app = new Hono<{ Variables: { questionId: string } }>();

  app.use("/residents/:id/ask", async (c, next) => {
    const residentId = c.req.param("id");
    if (c.req.method !== "POST") return next();
    if (!town.has(residentId)) return c.json({ error: "no such resident" }, 404);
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
  app.use("/residents/:id/ask", payment);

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

  return app;
}
