/**
 * A full market on Hedera testnet under a rehearsal id: open its pool, one YES and one NO trade from the broker's
 * account, settle it NO and redeem. Usage: pnpm hedera:defi-rehearse <id>
 */
import type { Market } from "@oddsville/shared";
import { z } from "zod";
import { loadHederaDeployment } from "./hedera-deployment";
import { createHederaMarkets, type HederaState } from "./hedera-markets";

const env = z.object({ HEDERA_OPERATOR_KEY: z.string().min(64), BROKER_KEY: z.string().min(64), HEDERA_RPC_URL: z.url().default("https://testnet.hashio.io/api") }).parse(process.env);
const { odd, book, pool } = loadHederaDeployment();
if (!odd || !book || !pool) throw new Error("run pnpm hedera:defi-setup first");
const id = process.argv[2] ?? "rehearsal-1";
let saved: HederaState | undefined;
const link = (hash: string) => `https://hashscan.io/testnet/transaction/${hash}`;
const markets = await createHederaMarkets({
  rpcUrl: env.HEDERA_RPC_URL,
  deployment: { odd, book, pool },
  townKey: `0x${env.HEDERA_OPERATOR_KEY.slice(-64)}`,
  traderKey: `0x${env.BROKER_KEY.slice(-64)}`,
  namespace: `rehearsal/${id}`,
  load: async () => saved,
  save: async (state) => {
    saved = state;
  },
  onProof: ({ feature, hash }) => console.log(`${feature}: ${link(hash)}`),
  log: console.log,
});
const market: Market = {
  id,
  status: "open",
  question: "Rehearsal: will the Hedera pool work?",
  headline: "Rehearsal",
  subjects: ["dev"],
  closeDay: 9,
  openingProbability: 0.3,
  condition: { kind: "business_open", residentId: "mara", day: 9 },
};
await markets.sync([market], async () => undefined);
console.log(`price ${await markets.price(id)}`, await markets.wallet(id));
for (const side of ["yes", "no"] as const) {
  const done = await markets.trade(id, side, 10);
  console.log(`${side}: price ${done.priceAfter}, gas ${Number(done.gasTinybars) / 1e8} HBAR ${link(done.hash)}`);
}
console.log(await markets.wallet(id));
await markets.sync([{ ...market, status: "resolved", outcome: "no" }], async () => "rehearsal, no Hedera message");
console.log("after settling NO", await markets.wallet(id));
