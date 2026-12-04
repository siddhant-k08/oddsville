/**
 * Points each founding resident's `oddsville.hedera` record at their own Hedera account (from
 * packages/hedera/residents.testnet.json), so anyone resolving their name finds where to pay them. The town signs.
 * Usage: pnpm ens:hedera
 */
import { loadResidentAccounts } from "@oddsville/hedera";
import { createPublicClient, http } from "viem";
import { sepolia } from "viem/chains";
import { normalize } from "viem/ens";
import { z } from "zod";
import { asKey, ensStore, etherscanTx } from "./chain";
import { loadDeployment } from "./deployment";

const env = z.object({ SEPOLIA_RPC_URL: z.url(), SEPOLIA_DEPLOYER_KEY: z.string().min(64), ENS_AGENT_SEED: z.string().min(64) }).parse(process.env);
const deployment = loadDeployment();
if (!deployment) throw new Error("run pnpm ens:setup first");
const store = ensStore({ rpcUrl: env.SEPOLIA_RPC_URL, deployment, signers: { seed: asKey(env.ENS_AGENT_SEED), townKey: asKey(env.SEPOLIA_DEPLOYER_KEY) } });
const reader = createPublicClient({ chain: sepolia, transport: http(env.SEPOLIA_RPC_URL) });

for (const [residentId, accountId] of Object.entries(loadResidentAccounts())) {
  const name = normalize(`${residentId}.${deployment.parent}`);
  if ((await reader.getEnsText({ name, key: "oddsville.hedera" })) === accountId) {
    console.log(`${name} already says ${accountId}`);
    continue;
  }
  const hash = await store.write(residentId, "town", { "oddsville.hedera": accountId });
  console.log(`${name} oddsville.hedera = ${accountId}: ${etherscanTx(hash)}`);
}
