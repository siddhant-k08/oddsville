/** One-time setup on Sepolia: the town dollar (ODD), the MarketBook, and the hook at an address that carries its flags. */
import { asKey } from "@oddsville/ens";
import { concat, createPublicClient, createWalletClient, encodeAbiParameters, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { z } from "zod";
import { bookAbi, bookArtifact, etherscanAddress, etherscanTx, hookArtifact, SEPOLIA_V4, tokenAbi, townToken } from "./contracts";
import { loadDeployment, saveDeployment } from "./deployment";
import { HOOK_FLAGS, mineSalt } from "./math";

const env = z.object({ SEPOLIA_RPC_URL: z.url(), SEPOLIA_DEPLOYER_KEY: z.string().min(64) }).parse(process.env);
const town = privateKeyToAccount(asKey(env.SEPOLIA_DEPLOYER_KEY));
const transport = http(env.SEPOLIA_RPC_URL);
const client = createPublicClient({ chain: sepolia, transport });
const wallet = createWalletClient({ account: town, chain: sepolia, transport });
const deployment = loadDeployment();

if (!deployment.odd) {
  const hash = await wallet.deployContract({ abi: tokenAbi, bytecode: townToken.bytecode, args: ["Oddsville Dollar", "ODD", town.address] });
  const receipt = await client.waitForTransactionReceipt({ hash });
  if (!receipt.contractAddress) throw new Error("the dollar has no address");
  deployment.odd = receipt.contractAddress;
  saveDeployment(deployment);
  console.log(`town dollar (ODD): ${etherscanTx(hash)}`);
}

if (!deployment.book) {
  const hash = await wallet.deployContract({ abi: bookAbi, bytecode: bookArtifact.bytecode, args: [deployment.odd, town.address] });
  const receipt = await client.waitForTransactionReceipt({ hash });
  if (!receipt.contractAddress) throw new Error("the book has no address");
  deployment.book = receipt.contractAddress;
  saveDeployment(deployment);
  console.log(`market book: ${etherscanTx(hash)}`);
}

if (!deployment.hook) {
  const args = encodeAbiParameters(
    [{ type: "address" }, { type: "address" }, { type: "address" }],
    [SEPOLIA_V4.poolManager, town.address, deployment.book],
  );
  const initCode = concat([hookArtifact.bytecode, args]);
  const { salt, address } = mineSalt(SEPOLIA_V4.create2, initCode, HOOK_FLAGS.beforeInitialize | HOOK_FLAGS.beforeSwap);
  console.log(`hook address mined: ${address} (salt ${salt})`);
  if (!(await client.getCode({ address }))) {
    const hash = await wallet.sendTransaction({ to: SEPOLIA_V4.create2, data: concat([salt, initCode]) as Hex });
    const receipt = await client.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") throw new Error(`hook deploy reverted: ${hash}`);
    console.log(`hook deployed: ${etherscanTx(hash)}`);
  }
  if (!(await client.getCode({ address }))) throw new Error("no code at the hook address");
  deployment.hook = address;
  deployment.salt = salt;
  deployment.insiderGate = true;
  saveDeployment(deployment);
}

console.log(`ODD ${etherscanAddress(deployment.odd)}`);
console.log(`book ${etherscanAddress(deployment.book)}`);
console.log(`hook ${etherscanAddress(deployment.hook)}`);
