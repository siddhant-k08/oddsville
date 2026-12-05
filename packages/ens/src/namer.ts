import { randomBytes } from "node:crypto";
import {
  bytesToHex,
  createPublicClient,
  createWalletClient,
  encodeFunctionData,
  http,
  zeroAddress,
  type Abi,
  type Address,
  type ContractFunctionArgs,
  type ContractFunctionName,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { ALL_ROLES, factoryAbi, registryAbi, resolverAbi, SEPOLIA_ENS } from "./contracts";
import type { Deployment } from "./deployment";
import { directoryCall } from "./directory";
import { agentKey, dnsName, textSetter } from "./names";
import { OWN_KEYS } from "./records";

const YEAR = 365n * 24n * 60n * 60n;
const ETH_COIN_TYPE = 60n;
const CONFIRM_MS = 180_000;

export type Entry = Deployment["residents"][string];
/** A visitor's name on its way to being registered. */
export type BettorEntry = { label: string; resolver?: string | undefined; subname: boolean };

type Options = {
  rpcUrl: string;
  /** Shared with the record store, so a newcomer's resolver is known to it as soon as it exists. */
  deployment: Deployment;
  seed: Hex;
  townKey: Hex;
  /** Where paid questions go, for the records. */
  publicUrl: string;
  payTo: string;
  /** Saves a newcomer's progress, so a restart continues where it stopped. */
  save: (residentId: string, entry: Entry) => Promise<void>;
  onProof?: (feature: string, hash: Hex) => Promise<void>;
  log: (message: string) => void;
};

/** Gives a newcomer `id.parent` on ENSv2 at runtime: a resolver with their records, the subname, and their own write rights. */
export function createNamer({ rpcUrl, deployment, seed, townKey, publicUrl, payTo, save, onProof, log }: Options) {
  const transport = http(rpcUrl);
  const reader = createPublicClient({ chain: sepolia, transport });
  const town = privateKeyToAccount(townKey);
  const wallet = createWalletClient({ account: town, chain: sepolia, transport });
  let queue: Promise<unknown> = Promise.resolve();

  async function send<const A extends Abi, F extends ContractFunctionName<A, "nonpayable">>(
    feature: string,
    address: Address,
    abi: A,
    functionName: F,
    args: ContractFunctionArgs<A, "nonpayable", F>,
  ): Promise<unknown> {
    const { request, result } = await reader.simulateContract({ account: town, address, abi, functionName, args } as never);
    const hash = await wallet.writeContract(request as never);
    const receipt = await reader.waitForTransactionReceipt({ hash, timeout: CONFIRM_MS });
    if (receipt.status !== "success") throw new Error(`${functionName} was reverted: ${hash}`);
    await onProof?.(feature, hash);
    return result;
  }

  const textCalls = (fullName: Hex, records: Record<string, string>) =>
    Object.entries(records).map(([key, value]) => encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: [fullName, key, value] }));

  /** Keeps the list of agents on the town's own name current. */
  async function publishDirectory() {
    if (deployment.parentResolver) await send("ens_record", deployment.parentResolver, resolverAbi, "multicall", [[directoryCall(deployment)]]);
  }

  async function name(residentId: string, display: string, job: string) {
    const registry = deployment.userRegistry;
    if (!registry) throw new Error("the town has no ENS registry");
    const agent = privateKeyToAccount(agentKey(seed, residentId));
    const entry: Entry = (deployment.residents[residentId] ??= { wallet: agent.address, subname: false, granted: false });
    const fullName = `${residentId}.${deployment.parent}`;
    const endpoint = `${publicUrl}/residents/${residentId}/ask`;

    if (!entry.resolver) {
      const records: Record<string, string> = {
        description: `${display}, ${job}. A newcomer to Oddsville, brought by a visitor.`,
        "agent-context": `${display} is an AI resident of Oddsville. Pay to ask them a question over x402: they may tell the truth, lie or refuse. A hash of every paid answer goes to Hedera before it is returned.`,
        "agent-endpoint[web]": endpoint,
        "oddsville.job": job,
        "oddsville.x402": endpoint,
        "oddsville.hedera": payTo,
      };
      const calls = [
        ...Object.entries(records).map(([key, value]) => encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: [dnsName(fullName), key, value] })),
        encodeFunctionData({ abi: resolverAbi, functionName: "setAddress", args: [dnsName(fullName), ETH_COIN_TYPE, agent.address] }),
      ];
      const init = encodeFunctionData({ abi: resolverAbi, functionName: "initialize", args: [[{ account: town.address, roleBitmap: ALL_ROLES }], calls] });
      const salt = BigInt(bytesToHex(randomBytes(32)));
      entry.resolver = (await send("ens_deploy", SEPOLIA_ENS.verifiableFactory, factoryAbi, "deployProxy", [
        SEPOLIA_ENS.permissionedResolverImpl,
        salt,
        init,
      ])) as Address;
      await save(residentId, entry);
    }
    if (!entry.subname) {
      const expiry = (await reader.getBlock()).timestamp + YEAR - 86_400n;
      await send("ens_subname", registry, registryAbi, "register", [residentId, town.address, zeroAddress, entry.resolver, ALL_ROLES, expiry]);
      entry.subname = true;
      await save(residentId, entry);
    }
    if (!entry.granted) {
      const grants = OWN_KEYS.map((key) => encodeFunctionData({ abi: resolverAbi, functionName: "grantSetterRoles", args: [textSetter(key), agent.address] }));
      await send("ens_roles", entry.resolver, resolverAbi, "multicall", [grants]);
      entry.granted = true;
      await save(residentId, entry);
    }
    await publishDirectory();
    log(`ens: ${fullName} is ready`);
  }

  /** One newcomer at a time; a failure is logged and tried again by the next call. */
  const serial = (work: () => Promise<void>) => {
    const next = queue.then(work).catch((error: unknown) => log(`ens: ${error instanceof Error ? error.message.slice(0, 300) : String(error)}`));
    queue = next;
    return next;
  };

  /** The town marks a departed newcomer's name, which stays theirs. */
  async function moveAway(residentId: string, display: string) {
    const entry = deployment.residents[residentId];
    if (!entry?.resolver || !entry.subname || entry.movedAway) return;
    const fullName = dnsName(`${residentId}.${deployment.parent}`);
    const calls = [
      encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: [fullName, "description", `${display} lived in Oddsville for a while, then moved away to the city.`] }),
      encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: [fullName, "oddsville.status", "moved away"] }),
    ];
    await send("ens_record", entry.resolver, resolverAbi, "multicall", [calls]);
    entry.movedAway = true;
    await save(residentId, entry);
    await publishDirectory();
    log(`ens: ${residentId}.${deployment.parent} marked as moved away`);
  }

  /** A visitor's name: a resolver with their record, and the subname, which they own. */
  async function nameBettor(entry: BettorEntry, owner: Address, records: Record<string, string>, keep: () => Promise<void>) {
    const registry = deployment.userRegistry;
    if (!registry) throw new Error("the town has no ENS registry");
    const fullName = dnsName(`${entry.label}.${deployment.parent}`);
    if (!entry.resolver) {
      const calls = [...textCalls(fullName, records), encodeFunctionData({ abi: resolverAbi, functionName: "setAddress", args: [fullName, ETH_COIN_TYPE, owner] })];
      const init = encodeFunctionData({ abi: resolverAbi, functionName: "initialize", args: [[{ account: town.address, roleBitmap: ALL_ROLES }], calls] });
      entry.resolver = (await send("ens_deploy", SEPOLIA_ENS.verifiableFactory, factoryAbi, "deployProxy", [SEPOLIA_ENS.permissionedResolverImpl, BigInt(bytesToHex(randomBytes(32))), init])) as Address;
      await keep();
    }
    const expiry = (await reader.getBlock()).timestamp + YEAR - 86_400n;
    await send("ens_subname", registry, registryAbi, "register", [entry.label, owner, zeroAddress, entry.resolver as Address, ALL_ROLES, expiry]);
    entry.subname = true;
    await keep();
  }

  async function updateBettor(entry: BettorEntry, records: Record<string, string>) {
    if (!entry.resolver) return;
    await send("ens_record", entry.resolver as Address, resolverAbi, "multicall", [textCalls(dnsName(`${entry.label}.${deployment.parent}`), records)]);
  }

  /** Like `serial`, but the caller hears about a failure. */
  const queued = <T>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(work, work);
    queue = next.catch(() => undefined);
    return next;
  };

  return {
    bettor: {
      name: (entry: BettorEntry, owner: Address, records: Record<string, string>, keep: () => Promise<void>) => queued(() => nameBettor(entry, owner, records, keep)),
      update: (entry: BettorEntry, records: Record<string, string>) => queued(() => updateBettor(entry, records)),
    },
    name: (residentId: string, display: string, job: string) => serial(() => name(residentId, display, job)),
    moveAway: (residentId: string, display: string) => serial(() => moveAway(residentId, display)),
    /** Whether the name is set up and the resident may write their own records. */
    ready: (residentId: string) => Boolean(deployment.residents[residentId]?.granted && !deployment.residents[residentId]?.movedAway),
  };
}
export type Namer = ReturnType<typeof createNamer>;
