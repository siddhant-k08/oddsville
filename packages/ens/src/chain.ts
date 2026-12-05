import { createPublicClient, createWalletClient, encodeFunctionData, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { normalize } from "viem/ens";
import { sepolia } from "viem/chains";
import { resolverAbi } from "./contracts";
import type { Deployment } from "./deployment";
import type { RecordStore } from "./keeper";
import { agentKey, dnsName } from "./names";
import { LIVE_KEYS } from "./records";

const CONFIRM_MS = 120_000;

export const asKey = (raw: string): Hex => (raw.startsWith("0x") ? raw : `0x${raw}`) as Hex;
export const etherscanTx = (hash: string): string => `https://sepolia.etherscan.io/tx/${hash}`;
export const ensProfile = (name: string): string => `https://sepolia.app.ens.domains/${name}`;

/** The address an ENS name resolves to, through the Universal Resolver like any client. */
export async function ensAddress(rpcUrl: string, name: string): Promise<`0x${string}` | undefined> {
  const reader = createPublicClient({ chain: sepolia, transport: http(rpcUrl) });
  return (await reader.getEnsAddress({ name: normalize(name) })) ?? undefined;
}

type Options = {
  rpcUrl: string;
  deployment: Deployment;
  /** Needed to write: residents sign with wallets derived from the seed, the town with its key. */
  signers?: { seed: Hex; townKey: Hex };
};

/** Records on ENS. Reads go through the Universal Resolver, exactly as any ENS client would. */
export function ensStore({ rpcUrl, deployment, signers }: Options): RecordStore {
  const transport = http(rpcUrl);
  const reader = createPublicClient({ chain: sepolia, transport });
  const nameOf = (residentId: string) => normalize(`${residentId}.${deployment.parent}`);

  return {
    async read(residentId) {
      const name = nameOf(residentId);
      const values = await Promise.all(LIVE_KEYS.map((key) => reader.getEnsText({ name, key })));
      return Object.fromEntries(LIVE_KEYS.flatMap((key, i) => (values[i] ? [[key, values[i]]] : [])));
    },

    async write(residentId, as, records) {
      if (!signers) throw new Error("this town may read ENS but not write to it");
      const resolver = deployment.residents[residentId]?.resolver;
      if (!resolver) throw new Error(`${residentId} has no resolver`);
      const account = privateKeyToAccount(as === "resident" ? agentKey(signers.seed, residentId) : signers.townKey);
      const name = dnsName(nameOf(residentId));
      const calls = Object.entries(records).map(([key, value]) =>
        encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: [name, key, value] }),
      );
      // Simulated first, so a refused write costs nothing and says why.
      const { request } = await reader.simulateContract({
        address: resolver,
        abi: resolverAbi,
        functionName: "multicall",
        args: [calls],
        account,
      });
      const hash = await createWalletClient({ account, chain: sepolia, transport }).writeContract(request);
      const receipt = await reader.waitForTransactionReceipt({ hash, timeout: CONFIRM_MS });
      if (receipt.status !== "success") throw new Error(`the write was reverted: ${hash}`);
      return hash;
    },
  };
}
