/**
 * Puts the town on ENSv2 (Sepolia): registers the parent name, gives it a registry of its own, and
 * gives every resident a subname, a resolver and a wallet that may write only their live records.
 * Safe to run again: it continues from deployment.sepolia.json.
 */
import { addProofLink, openDb } from "@oddsville/db";
import { heroScenario } from "@oddsville/engine";
import { setEnvValue } from "@oddsville/hedera";
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import {
  bytesToHex,
  createPublicClient,
  createWalletClient,
  encodeFunctionData,
  formatEther,
  http,
  parseEther,
  zeroAddress,
  zeroHash,
  type Abi,
  type Address,
  type ContractFunctionArgs,
  type ContractFunctionName,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { z } from "zod";
import { asKey, ensProfile, etherscanTx } from "./chain";
import { ALL_ROLES, factoryAbi, registrarAbi, registryAbi, resolverAbi, SEPOLIA_ENS, tokenAbi } from "./contracts";
import { Deployment, loadDeployment, saveDeployment } from "./deployment";
import { agentKey, dnsName, textSetter } from "./names";
import { OWN_KEYS } from "./records";

const YEAR = 365n * 24n * 60n * 60n;
const FUNDING = parseEther("0.01");
const ETH_COIN_TYPE = 60n;

const env = z
  .object({
    DATABASE_URL: z.string().min(1),
    SEPOLIA_RPC_URL: z.url(),
    SEPOLIA_DEPLOYER_KEY: z.string().min(1),
    ENS_PARENT_NAME: z.string().regex(/^[a-z0-9-]+\.eth$/),
    ENS_AGENT_SEED: z.string().optional(),
    ENS_PUBLIC_URL: z.url().default("https://oddsville-world.onrender.com"),
    BROKER_ID: z.string().optional(),
    X402_PAY_TO: z.string().min(1),
  })
  .parse(process.env);

let seed = env.ENS_AGENT_SEED as Hex | undefined;
if (!seed) {
  seed = bytesToHex(randomBytes(32));
  const envFile = new URL("../../../.env", import.meta.url);
  writeFileSync(envFile, setEnvValue(readFileSync(envFile, "utf8"), "ENS_AGENT_SEED", seed));
  console.log("made a new ENS_AGENT_SEED and saved it to .env");
}

const transport = http(env.SEPOLIA_RPC_URL);
const reader = createPublicClient({ chain: sepolia, transport });
const town = privateKeyToAccount(asKey(env.SEPOLIA_DEPLOYER_KEY));
const wallet = createWalletClient({ account: town, chain: sepolia, transport });
const database = openDb(env.DATABASE_URL);
await database.migrate();

const state = loadDeployment() ?? Deployment.parse({ parent: env.ENS_PARENT_NAME });
if (state.parent !== env.ENS_PARENT_NAME) throw new Error(`deployment.sepolia.json is for ${state.parent}`);
const label = state.parent.replace(/\.eth$/, "");

async function proof(feature: string, hash: Hex, what: string) {
  const receipt = await reader.waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (receipt.status !== "success") throw new Error(`${what} was reverted: ${hash}`);
  await addProofLink(database.db, { feature, network: "sepolia", ref: hash, url: etherscanTx(hash) });
  console.log(`${what}: ${etherscanTx(hash)}`);
}

/** Simulates, sends and waits. Returns what the call would return, such as a new proxy's address. */
async function send<const A extends Abi, F extends ContractFunctionName<A, "nonpayable">>(
  feature: string,
  what: string,
  address: Address,
  abi: A,
  functionName: F,
  args: ContractFunctionArgs<A, "nonpayable", F>,
): Promise<unknown> {
  const { request, result } = await reader.simulateContract({ account: town, address, abi, functionName, args } as never);
  await proof(feature, await wallet.writeContract(request as never), what);
  return result;
}

async function deployProxy(what: string, implementation: Address, data: Hex): Promise<Address> {
  const salt = BigInt(bytesToHex(randomBytes(32)));
  return (await send("ens_deploy", what, SEPOLIA_ENS.verifiableFactory, factoryAbi, "deployProxy", [implementation, salt, data])) as Address;
}

const deployResolver = (what: string, calls: Hex[]) =>
  deployProxy(
    what,
    SEPOLIA_ENS.permissionedResolverImpl,
    encodeFunctionData({ abi: resolverAbi, functionName: "initialize", args: [[{ account: town.address, roleBitmap: ALL_ROLES }], calls] }),
  );

const texts = (name: string, records: Record<string, string>, address: Address): Hex[] => [
  ...Object.entries(records).map(([key, value]) =>
    encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: [dnsName(name), key, value] }),
  ),
  encodeFunctionData({ abi: resolverAbi, functionName: "setAddress", args: [dnsName(name), ETH_COIN_TYPE, address] }),
];

async function registerParent() {
  state.userRegistry ??= await deployProxy(
    "town registry",
    SEPOLIA_ENS.userRegistryImpl,
    encodeFunctionData({ abi: registryAbi, functionName: "initialize", args: [[{ account: town.address, roleBitmap: ALL_ROLES }]] }),
  );
  saveDeployment(state);
  state.parentResolver ??= await deployResolver(
    "parent resolver",
    texts(
      state.parent,
      {
        description: "Oddsville, a living AI town where every rumor becomes a prediction market",
        url: env.ENS_PUBLIC_URL,
        "agent-context": "A town of AI residents. Each subname is one agent that can be paid over x402 to answer a question.",
      },
      town.address,
    ),
  );
  saveDeployment(state);
  if (state.registered) return;

  const registrar = { address: SEPOLIA_ENS.ethRegistrar, abi: registrarAbi } as const;
  if (!(await reader.readContract({ ...registrar, functionName: "isAvailable", args: [label] }))) {
    throw new Error(`${state.parent} is taken`);
  }
  state.commitment ??= { secret: bytesToHex(randomBytes(32)) };
  saveDeployment(state);
  const args = [label, town.address, state.commitment.secret as Hex, state.userRegistry, state.parentResolver, YEAR] as const;
  const commitment = await reader.readContract({ ...registrar, functionName: "makeCommitment", args: [...args, zeroHash] });
  const committedAt = () => reader.readContract({ ...registrar, functionName: "commitmentAt", args: [commitment] });
  if ((await committedAt()) === 0n) await send("ens_register", "commitment", registrar.address, registrarAbi, "commit", [commitment]);

  const ready = (await committedAt()) + (await reader.readContract({ ...registrar, functionName: "MIN_COMMITMENT_AGE" }));
  console.log("waiting for the commitment to age");
  while ((await reader.getBlock()).timestamp <= ready) await new Promise((done) => setTimeout(done, 6000));

  const [base, premium] = await reader.readContract({ ...registrar, functionName: "getRegisterPrice", args: [label, YEAR, SEPOLIA_ENS.mockUsdc] });
  const price = base + premium;
  const held = await reader.readContract({ address: SEPOLIA_ENS.mockUsdc, abi: tokenAbi, functionName: "balanceOf", args: [town.address] });
  if (held < price) await send("ens_register", "test USDC minted", SEPOLIA_ENS.mockUsdc, tokenAbi, "mint", [town.address, price]);
  await send("ens_register", "price approved", SEPOLIA_ENS.mockUsdc, tokenAbi, "approve", [registrar.address, price]);
  await send("ens_register", `registered ${state.parent}`, registrar.address, registrarAbi, "register", [...args, SEPOLIA_ENS.mockUsdc, zeroHash]);
  state.registered = true;
  delete state.commitment;
  saveDeployment(state);
}

async function setUpResident(id: string, name: string, job: string) {
  const registry = state.userRegistry;
  if (!registry) throw new Error("the town has no registry");
  const agent = privateKeyToAccount(agentKey(seed as Hex, id));
  const entry = (state.residents[id] ??= { wallet: agent.address, subname: false, granted: false });
  if (entry.wallet !== agent.address) throw new Error(`ENS_AGENT_SEED does not match the wallet recorded for ${id}`);
  const fullName = `${id}.${state.parent}`;
  const endpoint = `${env.ENS_PUBLIC_URL}/residents/${id}/ask`;
  const payee = id === heroScenario().scenario.brokerId && env.BROKER_ID ? env.BROKER_ID : env.X402_PAY_TO;

  entry.resolver ??= await deployResolver(
    `resolver for ${id}`,
    texts(
      fullName,
      {
        description: `${name}, ${job}. A resident of Oddsville.`,
        "agent-context": `${name} is an AI resident of Oddsville. Pay to ask them a question over x402: they may tell the truth, lie or refuse. A hash of every paid answer goes to Hedera before it is returned. Their odds, mood, wealth and honesty are in the oddsville.* records.`,
        "agent-endpoint[web]": endpoint,
        "oddsville.job": job,
        "oddsville.x402": endpoint,
        "oddsville.hedera": payee,
      },
      agent.address,
    ),
  );
  saveDeployment(state);

  if (!entry.subname) {
    const expiry = (await reader.getBlock()).timestamp + YEAR - 86_400n;
    await send("ens_subname", `registered ${fullName}`, registry, registryAbi, "register", [id, town.address, zeroAddress, entry.resolver, ALL_ROLES, expiry]);
    entry.subname = true;
    saveDeployment(state);
  }
  if (!entry.granted) {
    const grants = OWN_KEYS.map((key) => encodeFunctionData({ abi: resolverAbi, functionName: "grantSetterRoles", args: [textSetter(key), agent.address] }));
    await send("ens_roles", `${id} may write their own ${OWN_KEYS.join(", ")}`, entry.resolver, resolverAbi, "multicall", [grants]);
    entry.granted = true;
    saveDeployment(state);
  }
  if ((await reader.getBalance({ address: agent.address })) < FUNDING / 2n) {
    await proof("ens_fund", await wallet.sendTransaction({ to: agent.address, value: FUNDING }), `sent ${formatEther(FUNDING)} test ETH to ${id}`);
  }
}

try {
  console.log(`town wallet ${town.address}, ${formatEther(await reader.getBalance({ address: town.address }))} ETH`);
  await registerParent();
  if (!state.linked && state.userRegistry) {
    await send("ens_register", "registry linked to its parent", state.userRegistry, registryAbi, "setParent", [SEPOLIA_ENS.ethRegistry, label]);
    state.linked = true;
    saveDeployment(state);
  }
  for (const persona of heroScenario().config.personas) await setUpResident(persona.id, persona.name, persona.job);
  console.log(`town wallet now ${formatEther(await reader.getBalance({ address: town.address }))} ETH`);
  console.log(`profile ${ensProfile(`mara.${state.parent}`)}`);
} finally {
  await database.close();
}
