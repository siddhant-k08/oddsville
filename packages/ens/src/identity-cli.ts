/**
 * Writes each registered resident's identity records, signed by the town: the ENSIP-25 link to their ERC-8004 entry,
 * their A2A card (ENSIP-26) and what they want to be paid in. Safe to run again. Usage: pnpm ens:identity
 */
import { loadResidentAccounts } from "@oddsville/hedera";
import { createPublicClient, http } from "viem";
import { sepolia } from "viem/chains";
import { normalize } from "viem/ens";
import { z } from "zod";
import { asKey, ensStore, etherscanTx } from "./chain";
import { loadDeployment } from "./deployment";
import { A2A_ENDPOINT, cardUrl, loadAgentIds, PAYMENT, paymentPreference, registrationKey } from "./identity";

const env = z
  .object({ SEPOLIA_RPC_URL: z.url(), SEPOLIA_DEPLOYER_KEY: z.string().min(64), ENS_AGENT_SEED: z.string().min(64), ENS_PUBLIC_URL: z.url().default("https://oddsville-world.onrender.com") })
  .parse(process.env);
const deployment = loadDeployment();
if (!deployment) throw new Error("run pnpm ens:setup first");
const base = env.ENS_PUBLIC_URL.replace(/\/$/, "");
const store = ensStore({ rpcUrl: env.SEPOLIA_RPC_URL, deployment, signers: { seed: asKey(env.ENS_AGENT_SEED), townKey: asKey(env.SEPOLIA_DEPLOYER_KEY) } });
const reader = createPublicClient({ chain: sepolia, transport: http(env.SEPOLIA_RPC_URL) });
const accounts = loadResidentAccounts();

for (const [id, agentId] of Object.entries(loadAgentIds())) {
  const account = accounts[id];
  if (!account) continue;
  const name = normalize(`${id}.${deployment.parent}`);
  const wanted = { [registrationKey(agentId)]: "1", [A2A_ENDPOINT]: cardUrl(base, id), [PAYMENT]: paymentPreference({ account, asset: "0.0.429274" }) };
  const entries = await Promise.all(Object.entries(wanted).map(async ([key, value]) => ((await reader.getEnsText({ name, key })) === value ? undefined : [key, value])));
  const due = Object.fromEntries(entries.filter((e): e is string[] => e !== undefined) as [string, string][]);
  if (Object.keys(due).length === 0) {
    console.log(`${name} is up to date`);
    continue;
  }
  const hash = await store.write(id, "town", due);
  console.log(`${name} ${Object.keys(due).length} records: ${etherscanTx(hash)}`);
}
