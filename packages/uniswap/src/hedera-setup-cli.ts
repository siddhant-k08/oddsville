/** One-time setup on Hedera testnet's EVM: the town dollar, the MarketBook and the share pool. Usage: pnpm hedera:defi-setup */
import { createPublicClient, createWalletClient, http, type Abi, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { hederaTestnet } from "viem/chains";
import { z } from "zod";
import { bookAbi, bookArtifact, poolAbi, poolArtifact, tokenAbi, townToken } from "./contracts";
import { loadHederaDeployment, saveHederaDeployment } from "./hedera-deployment";

const env = z.object({ HEDERA_OPERATOR_KEY: z.string().min(64), HEDERA_RPC_URL: z.url().default("https://testnet.hashio.io/api") }).parse(process.env);
const town = privateKeyToAccount(`0x${env.HEDERA_OPERATOR_KEY.slice(-64)}`);
const transport = http(env.HEDERA_RPC_URL);
const client = createPublicClient({ chain: hederaTestnet, transport });
const wallet = createWalletClient({ account: town, chain: hederaTestnet, transport });
const deployment = loadHederaDeployment();

async function deploy(name: string, abi: Abi | readonly unknown[], bytecode: Hex, args: unknown[]) {
  const hash = await wallet.deployContract({ abi: abi as Abi, bytecode, args });
  const receipt = await client.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (receipt.status !== "success" || !receipt.contractAddress) throw new Error(`${name} did not deploy: ${hash}`);
  console.log(`${name}: https://hashscan.io/testnet/transaction/${hash}`);
  return receipt.contractAddress;
}

console.log(`deployer ${town.address}`);
if (!deployment.odd) {
  deployment.odd = await deploy("town dollar", tokenAbi, townToken.bytecode, ["Oddsville Dollar", "ODD", town.address]);
  saveHederaDeployment(deployment);
}
if (!deployment.book) {
  deployment.book = await deploy("market book", bookAbi, bookArtifact.bytecode, [deployment.odd, town.address]);
  saveHederaDeployment(deployment);
}
if (!deployment.pool) {
  deployment.pool = await deploy("share pool", poolAbi, poolArtifact.bytecode, [deployment.odd, deployment.book, town.address]);
  saveHederaDeployment(deployment);
}
console.log(deployment);
