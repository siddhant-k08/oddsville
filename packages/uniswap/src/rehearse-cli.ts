/**
 * A full market on Sepolia with a test id, outside any town: open the pool, a YES and a NO trade from rehearsal
 * wallets, close it, settle it NO in the book, pay everyone out, then one unchecked swap so the hook's refusal is on
 * chain. Usage: pnpm uniswap:rehearse <id>
 */
import { asKey } from "@oddsville/ens";
import type { Market } from "@oddsville/shared";
import { z } from "zod";
import { etherscanAddress, etherscanTx } from "./contracts";
import { loadDeployment } from "./deployment";
import type { Pools } from "./plan";
import { spaceSeed } from "./space";
import { createVenue, noAsset } from "./venue";

const env = z
  .object({ SEPOLIA_RPC_URL: z.url(), SEPOLIA_DEPLOYER_KEY: z.string().min(64), ENS_AGENT_SEED: z.string().min(64) })
  .parse(process.env);
const id = process.argv[2] ?? "rehearsal-1";
const { odd, hook, book, insiderGate } = loadDeployment();
if (!odd || !hook || !book) throw new Error("run pnpm uniswap:setup first");
let saved: Pools = {};
const venue = await createVenue({
  rpcUrl: env.SEPOLIA_RPC_URL,
  deployment: { odd, hook, book },
  townKey: asKey(env.SEPOLIA_DEPLOYER_KEY),
  seed: spaceSeed(asKey(env.ENS_AGENT_SEED), "rehearsal"),
  insiderGate: insiderGate === true,
  namespace: `rehearsal/${id}`,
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
const refs = (ref?: string) => ({ closing: async () => ref, deciding: async () => ref });
await venue.sync([market], refs());
console.log(`price after opening: ${(await venue.readPrices())[id]}`);
const yes = await venue.trade({ residentId: "juno", marketId: id, side: "yes", amount: 10 });
console.log(`juno bought YES: ${yes ? `${yes.priceAfter.toFixed(3)} ${etherscanTx(yes.hash)}` : "no trade"}`);
const no = await venue.trade({ residentId: "dev", marketId: id, side: "no", amount: 20 });
console.log(`dev bought NO: ${no ? `${no.priceAfter.toFixed(3)} ${etherscanTx(no.hash)}` : "no trade"}`);
// The market is about Dev: the Insider Gate refuses his swap on chain.
const insider = await venue.tryInsider(id, "dev");
console.log(`dev's own swap: ${insider.status}, ${insider.reason} ${etherscanTx(insider.hash)}`);
const dev = venue.residentAddress("dev");
const before = (await venue.holdings([dev])).get(dev.toLowerCase());
console.log(`dev holds ${before?.get("odd")} ODD wei and ${before?.get(noAsset(id))} NO wei`);
await venue.sync([{ ...market, status: "resolved", outcome: "no" }], refs("rehearsal, no Hedera message"));
const after = (await venue.holdings([dev])).get(dev.toLowerCase());
console.log(`after settling NO, dev holds ${after?.get("odd")} ODD wei and ${after?.get(noAsset(id))} NO wei`);
const refused = await venue.tryClosed(id, "juno");
console.log(`swap after closing: ${refused.status}, ${refused.reason} ${etherscanTx(refused.hash)}`);
console.log(`YES token ${etherscanAddress(venue.pools()[id]?.yes ?? "")}`);
console.log(`book ${etherscanAddress(book)}`);
