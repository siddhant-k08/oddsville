/**
 * Publishes the list of the town's agents on the parent name, signed by the town. Newcomers are added at runtime;
 * this sets it for the founding residents. Usage: pnpm ens:directory
 */
import { createPublicClient, createWalletClient, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { normalize } from "viem/ens";
import { z } from "zod";
import { asKey, etherscanTx } from "./chain";
import { loadDeployment } from "./deployment";
import { DIRECTORY, directoryCall, directoryOf } from "./directory";

const env = z.object({ SEPOLIA_RPC_URL: z.url(), SEPOLIA_DEPLOYER_KEY: z.string().min(64) }).parse(process.env);
const deployment = loadDeployment();
if (!deployment?.parentResolver) throw new Error("run pnpm ens:setup first");
const transport = http(env.SEPOLIA_RPC_URL);
const reader = createPublicClient({ chain: sepolia, transport });
const town = privateKeyToAccount(asKey(env.SEPOLIA_DEPLOYER_KEY));
const want = JSON.stringify(directoryOf(deployment));
const name = normalize(deployment.parent);

if ((await reader.getEnsText({ name, key: DIRECTORY })) !== want) {
  const hash = await createWalletClient({ account: town, chain: sepolia, transport }).sendTransaction({ to: deployment.parentResolver, data: directoryCall(deployment) });
  await reader.waitForTransactionReceipt({ hash, timeout: 180_000 });
  console.log(`${deployment.parent} ${DIRECTORY}: ${etherscanTx(hash)}`);
}
console.log(`${DIRECTORY} = ${await reader.getEnsText({ name, key: DIRECTORY })}`);
console.log(`url = ${await reader.getEnsText({ name, key: "url" })}`);
