import type { FacilitatorClient } from "@x402/core/server";

export const PAYER = "0.0.5005";
export const SETTLEMENT = "0.0.7162784@100.000000005";

/** Stands in for Blocky402. */
export function fakeFacilitator(log: string[] = [], down = false) {
  const state = { down, rejectSettlement: false, payer: PAYER };
  const reach = () => {
    if (state.down) throw new Error("facilitator unreachable");
  };
  const client: FacilitatorClient = {
    async getSupported() {
      reach();
      const kind = { x402Version: 2, scheme: "exact", network: "hedera:testnet" as const, extra: { feePayer: "0.0.7162784" } };
      return { kinds: [kind], extensions: [], signers: {} };
    },
    async verify() {
      reach();
      log.push("verify");
      return { isValid: true, payer: state.payer };
    },
    async settle() {
      reach();
      log.push("settle");
      return state.rejectSettlement
        ? { success: false, errorReason: "insufficient_funds", transaction: "", network: "hedera:testnet" }
        : { success: true, transaction: SETTLEMENT, network: "hedera:testnet", payer: state.payer };
    },
  };
  return { client, state };
}

type Asker = { request: (path: string, init?: RequestInit) => Response | Promise<Response> };

/** Does what a paying client does: reads the price from the 402, then sends a payment for it. */
export const payAndAsk = (app: Asker, resident: string, body: unknown) => payAndPost(app, `/residents/${resident}/ask`, body);

/** Buys a resident's tip on a market, optionally for a guest wallet. */
export const payAndTip = (app: Asker, resident: string, marketId: string, extra: Record<string, string> = {}) =>
  payAndPost(app, `/residents/${resident}/tips/${marketId}`, {}, extra);

export async function payAndPost(app: Asker, path: string, body: unknown, extra: Record<string, string> = {}): Promise<Response> {
  const send = (headers: Record<string, string>) =>
    app.request(path, { method: "POST", headers: { "content-type": "application/json", ...extra, ...headers }, body: JSON.stringify(body) });
  const unpaid = await send({});
  if (unpaid.status !== 402) return unpaid;
  const required = JSON.parse(Buffer.from(unpaid.headers.get("payment-required") ?? "", "base64").toString()) as {
    accepts: unknown[];
    resource?: unknown;
  };
  const payment = { x402Version: 2, accepted: required.accepts[0], resource: required.resource, payload: { transaction: "signed" } };
  return send({ "payment-signature": Buffer.from(JSON.stringify(payment)).toString("base64") });
}
