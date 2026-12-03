/** Asks a resident one paid question from the demo account: `pnpm x402:ask dev "Are you staying?"` */
import { hashscanTransaction } from "@oddsville/hedera";
import { AskReply } from "@oddsville/shared";
import { decodePaymentResponseHeader } from "@x402/core/http";
import { z } from "zod";
import { askConfig } from "./ask/config";
import { hederaPayer } from "./ask/demo";
import { maxPrice } from "./broker/pricing";

const env = z
  .object({ DEMO_PAYER_ID: z.string().min(1), DEMO_PAYER_KEY: z.string().min(1), PUBLIC_BASE_URL: z.url() })
  .parse(process.env);
const [residentId = "dev", question = "Are you staying at the bakery?"] = process.argv.slice(2);
const settings = askConfig(process.env);
if (!settings) throw new Error("X402_PAY_TO is not set");

const started = Date.now();
const pay = hederaPayer({
  accountId: env.DEMO_PAYER_ID,
  privateKey: env.DEMO_PAYER_KEY,
  baseUrl: env.PUBLIC_BASE_URL,
  asset: settings.asset,
  maxAmount: maxPrice(BigInt(settings.amount)).toString(),
});
const response = await pay(residentId, question);
const header = response.headers.get("payment-response");
const seconds = ((Date.now() - started) / 1000).toFixed(1);
if (!response.ok || !header) {
  console.log(`not answered (${response.status}) after ${seconds}s: ${(await response.text()).slice(0, 400)}`);
  const required = response.headers.get("payment-required");
  if (required) console.log(Buffer.from(required, "base64").toString().slice(0, 600));
  process.exit(1);
}
const reply = AskReply.parse(await response.json());
const { transaction } = decodePaymentResponseHeader(header);
console.log(`${residentId} answered in ${seconds}s: "${reply.answer}"`);
console.log(`receipt  ${reply.receipt.url}`);
console.log(`payment  ${hashscanTransaction(transaction)}`);
