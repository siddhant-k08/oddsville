/**
 * Registers each founding resident in the ERC-8004 Identity Registry on Hedera testnet, from their own account, so
 * the resident owns their entry. Safe to run again. Usage: pnpm agents:register
 */
import { agentKey, asKey, IDENTITY_REGISTRY, loadAgentIds, registrationUrl, saveAgentIds } from "@oddsville/ens";
import { createPublicClient, createWalletClient, http, parseAbi, parseEventLogs } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { hederaTestnet } from "viem/chains";
import { z } from "zod";

const abi = parseAbi(["function register(string agentURI) returns (uint256 agentId)", "event Registered(uint256 indexed agentId, string agentURI, address indexed owner)"]);
const env = z
  .object({ ENS_AGENT_SEED: z.string().min(64), BROKER_KEY: z.string().min(64), ENS_PUBLIC_URL: z.url().default("https://oddsville-world.onrender.com"), HEDERA_RPC_URL: z.url().default("https://testnet.hashio.io/api") })
  .parse(process.env);
const base = env.ENS_PUBLIC_URL.replace(/\/$/, "");
const transport = http(env.HEDERA_RPC_URL);
const client = createPublicClient({ chain: hederaTestnet, transport });
const ids = loadAgentIds();

for (const id of ["mara", "dev", "priya", "wren", "juno", "hollis"]) {
  if (ids[id] !== undefined) {
    console.log(`${id} is already agent ${ids[id]}`);
    continue;
  }
  // The broker's account has its own key; the others derive from the seed, like their ENS wallets.
  const account = privateKeyToAccount(id === "juno" ? `0x${env.BROKER_KEY.slice(-64)}` : agentKey(asKey(env.ENS_AGENT_SEED), id));
  const hash = await createWalletClient({ account, chain: hederaTestnet, transport }).writeContract({ address: IDENTITY_REGISTRY, abi, functionName: "register", args: [registrationUrl(base, id)] });
  const receipt = await client.waitForTransactionReceipt({ hash, timeout: 120_000, pollingInterval: 3_000 });
  if (receipt.status !== "success") throw new Error(`${id}'s registration reverted: ${hash}`);
  const [event] = parseEventLogs({ abi, eventName: "Registered", logs: receipt.logs });
  if (!event) throw new Error(`no Registered event for ${id}: ${hash}`);
  ids[id] = Number(event.args.agentId);
  saveAgentIds(ids);
  console.log(`${id} is agent ${ids[id]}: https://hashscan.io/testnet/transaction/${hash}`);
}
