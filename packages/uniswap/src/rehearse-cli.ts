/**
 * A full market on Sepolia with a test id, outside any town: open the pool, a YES and a NO trade from residents'
 * wallets, close it, then one unchecked swap so the hook's refusal is on chain. Usage: pnpm uniswap:rehearse <id>
 */
import { asKey } from "@oddsville/ens";
import type { Market } from "@oddsville/shared";
import { z } from "zod";
import { etherscanAddress, etherscanTx } from "./contracts";
import { loadDeployment } from "./deployment";
import type { Pools } from "./plan";
import { createVenue } from "./venue";

const env = z
  .object({ SEPOLIA_RPC_URL: z.url(), SEPOLIA_DEPLOYER_KEY: z.string().min(64), ENS_AGENT_SEED: z.string().min(64) })
  .parse(process.env);
const id = process.argv[2] ?? "rehearsal-1";
const { odd, hook } = loadDeployment();
if (!odd || !hook) throw new Error("run pnpm uniswap:setup first");
let saved: Pools = {};
const venue = await createVenue({
  rpcUrl: env.SEPOLIA_RPC_URL,
  deployment: { odd, hook },
  townKey: asKey(env.SEPOLIA_DEPLOYER_KEY),
  seed: asKey(env.ENS_AGENT_SEED),
  residents: ["dev", "juno"],
  load: async () => saved,
  save: async (pools) => {
    saved = pools;
  },
  log: console.log,
  onProof: ({ feature, hash }) => console.log(`${feature}: ${etherscanTx(hash)}`),
});
const market: Market = {
  id,
  status: "open",
  question: "Rehearsal: will the pool work?",
  headline: "Rehearsal",
  subjects: ["dev"],
  closeDay: 9,
  openingProbability: 0.7,
  condition: { kind: "business_open", residentId: "mara", day: 9 },
};
await venue.sync([market], async () => undefined);
console.log(`price after opening: ${(await venue.readPrices())[id]}`);
const yes = await venue.trade({ residentId: "juno", marketId: id, side: "yes", amount: 10 });
console.log(`juno bought YES: ${yes ? `${yes.priceAfter.toFixed(3)} ${etherscanTx(yes.hash)}` : "no trade"}`);
const no = await venue.trade({ residentId: "dev", marketId: id, side: "no", amount: 20 });
console.log(`dev bought NO: ${no ? `${no.priceAfter.toFixed(3)} ${etherscanTx(no.hash)}` : "no trade"}`);
await venue.sync([{ ...market, status: "closed" }], async () => "rehearsal, no Hedera message");
const refused = await venue.tryClosed(id, "juno");
console.log(`swap after closing: ${refused.status}, ${refused.reason} ${etherscanTx(refused.hash)}`);
console.log(`YES token ${etherscanAddress(venue.pools()[id]?.yes ?? "")}`);
