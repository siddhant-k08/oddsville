/**
 * Proof that a closed market refuses trades: sends one swap into a closed pool, unchecked, so the revert is on
 * chain. Usage: pnpm uniswap:try <marketId> [residentId] — reads pools from the town at TOWN_URL.
 */
import { asKey } from "@oddsville/ens";
import { z } from "zod";
import { etherscanTx } from "./contracts";
import { loadDeployment } from "./deployment";
import { Pools } from "./plan";
import { createVenue } from "./venue";

const env = z
  .object({
    SEPOLIA_RPC_URL: z.url(),
    SEPOLIA_DEPLOYER_KEY: z.string().min(64),
    ENS_AGENT_SEED: z.string().regex(/^0x[0-9a-f]{64}$/),
    TOWN_URL: z.url().default("https://oddsville-world.onrender.com"),
  })
  .parse(process.env);
const [marketId, residentId = "juno"] = process.argv.slice(2);
if (!marketId) throw new Error("usage: pnpm uniswap:try <marketId> [residentId]");
const { odd, hook, book } = loadDeployment();
if (!odd || !hook || !book) throw new Error("run pnpm uniswap:setup first");
const body = (await (await fetch(`${env.TOWN_URL}/uniswap`)).json()) as { pools: unknown };
const venue = await createVenue({
  rpcUrl: env.SEPOLIA_RPC_URL,
  deployment: { odd, hook, book },
  townKey: asKey(env.SEPOLIA_DEPLOYER_KEY),
  seed: env.ENS_AGENT_SEED as `0x${string}`,
  namespace: "season-2",
  residents: [residentId],
  load: async () => Pools.parse(body.pools),
  save: async () => {},
  log: console.log,
});
const result = await venue.tryClosed(marketId, residentId);
console.log(`swap by ${residentId} into ${marketId}: ${result.status}, reason ${result.reason}`);
console.log(etherscanTx(result.hash));
