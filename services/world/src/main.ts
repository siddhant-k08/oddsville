import { llmFromEnv } from "@oddsville/agents";
import { addGift, addProofLink, listGuests, loadState, openDb, saveState } from "@oddsville/db";
import { agentKey, asKey, createNamer, ensAddress, Deployment, ensStore, etherscanTx, loadDeployment } from "@oddsville/ens";
import { z } from "zod";
import { createHederaMarkets, createVenue, loadDeployment as loadPoolContracts, loadHederaDeployment, SEPOLIA_V4, spaceSeed, walletSpace } from "@oddsville/uniswap";
import { heroScenario, TICK_MS } from "@oddsville/engine";
import { hashscanTransaction, hederaClient, hederaConfig, hederaSubmit, loadResidentAccounts, readBalances, requireTopics, sendFromResident } from "@oddsville/hedera";
import { HTTPFacilitatorClient } from "@x402/core/server";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { MIN_TOKEN } from "./admin";
import { askConfig } from "./ask/config";
import { hederaPayer, partnerPayer } from "./ask/demo";
import { partnersFrom } from "./partners/buyer";
import { worldConfig } from "./config";
import { maxPrice } from "./broker/pricing";
import { ensConfig } from "./ens";
import { becomeLeader } from "./lease";
import { startService, type AskOptions } from "./service";

const log = (message: string) => console.log(`${new Date().toISOString()} ${message}`);
/** Gas is test ETH, but a resident should not be able to burn it all in an hour. */
const WRITES_PER_HOUR = 6;

const config = worldConfig(process.env);
const hedera = hederaConfig(process.env);
const topics = requireTopics(hedera.topics);
const database = openDb(config.databaseUrl);
await database.migrate();
let stopping = false;
// Before the town is up there is nothing to save, so a signal simply ends the process.
const quit = () => process.exit(0);
process.once("SIGINT", quit);
process.once("SIGTERM", quit);
const lease = await becomeLeader({
  db: database.db,
  holder: randomUUID(),
  port: config.port,
  log,
  onLost: () => {
    log("another instance took over the town, exiting");
    process.exit(1);
  },
});
const client = hederaClient(hedera.operatorId, hedera.operatorKey);

const { scenario, config: town } = heroScenario(config.seed);

const mirror = process.env.HEDERA_MIRROR_URL || "https://testnet.mirrornode.hedera.com";
const loopback = `http://127.0.0.1:${config.port}`;
const clients = [client];

function paidQuestions(): AskOptions | undefined {
  const settings = askConfig(process.env);
  if (!settings) return undefined;
  const { facilitatorUrl, demo, broker, ...price } = settings;
  const payer = (accountId: string, privateKey: string, maxAmount: string) =>
    hederaPayer({ accountId, privateKey, baseUrl: loopback, asset: price.asset, maxAmount });

  function trader({ id, key }: { id: string; key: string }) {
    const own = hederaClient(id, key);
    clients.push(own);
    return {
      accountId: id,
      // It pays its own fees; the topic still needs the town's key to accept the message.
      submit: hederaSubmit(own, hedera.operatorKey),
      // It buys at the town's price, never more.
      pay: payer(id, key, price.amount),
      balances: () => readBalances(mirror, id, price.asset),
    };
  }

  // The demo account may also pay the broker's dearest price.
  const demoLimit = broker ? maxPrice(BigInt(price.amount)).toString() : price.amount;
  const accounts = loadResidentAccounts();
  const seed = process.env.ENS_AGENT_SEED;
  // A resident refunds from their own account, signing with their own key: the broker's, or one from the seed.
  const refundUsdc = seed
    ? async (residentId: string, to: string, amount: bigint) => {
        const accountId = accounts[residentId];
        if (!accountId) throw new Error(`${residentId} has no Hedera account`);
        const keyHex = broker && accountId === broker.id ? broker.key : agentKey(asKey(seed), residentId);
        return sendFromResident({ accountId, keyHex, to, tokenId: price.asset, amount });
      }
    : undefined;
  return {
    ...price,
    accounts,
    publicUrl: process.env.ENS_PUBLIC_URL || "https://oddsville-world.onrender.com",
    ...(refundUsdc ? { refundUsdc } : {}),
    // Other teams' agents the broker buys from; only the deployed town spends on them unless asked.
    ...(broker && (walletSpace(process.env) === undefined || process.env.DEFI_BUY_TIPS === "true")
      ? { partners: { list: partnersFrom(process.env.EXTERNAL_AGENTS), pay: partnerPayer({ accountId: broker.id, privateKey: broker.key }), everyMs: Number(process.env.EXTERNAL_AGENTS_EVERY_MIN || 120) * 60_000 } }
      : {}),
    ...(demo ? { demoPayer: demo.id } : {}),
    // Money moving between the residents' own accounts is the town's, never revenue.
    ownAccounts: [...price.ownAccounts, ...Object.values(accounts)],
    scenario,
    facilitator: new HTTPFacilitatorClient({ url: facilitatorUrl }),
    ...(demo ? { demo: { pay: payer(demo.id, demo.key, demoLimit), perHour: demo.perHour } } : {}),
    ...(broker ? { broker: trader(broker) } : {}),
  };
}
const ask = paidQuestions();

const NEWCOMER_NAMES = "ens.newcomers";

async function records() {
  const settings = ensConfig(process.env, loadDeployment());
  if (!settings) return undefined;
  const { deployment, signers } = settings;
  // Newcomers' names are made at runtime, so they live in the database, not in deployment.sepolia.json.
  const named = z.record(z.string(), Deployment.shape.residents.unwrap().valueType).parse((await loadState(database.db, NEWCOMER_NAMES)) ?? {});
  for (const [id, entry] of Object.entries(named)) deployment.residents[id] ??= entry;
  const save = async (id: string, entry: (typeof named)[string]) => {
    named[id] = entry;
    await saveState(database.db, NEWCOMER_NAMES, named);
  };
  const namer = signers
    ? createNamer({
        rpcUrl: settings.rpcUrl,
        deployment,
        seed: signers.seed,
        townKey: signers.townKey,
        publicUrl: process.env.ENS_PUBLIC_URL || "https://oddsville-world.onrender.com",
        payTo: process.env.X402_PAY_TO ?? "",
        save,
        onProof: async (feature, hash) => {
          await addProofLink(database.db, { feature, network: "sepolia", ref: hash, url: etherscanTx(hash) });
        },
        log,
      })
    : undefined;
  const hasName = (id: string) => {
    const entry = deployment.residents[id];
    return Boolean(entry?.granted && !entry.movedAway);
  };
  return {
    store: ensStore(settings),
    parent: deployment.parent,
    writes: signers !== undefined,
    perHour: WRITES_PER_HOUR,
    hasName,
    ...(namer ? { namer } : {}),
  };
}
const ens = await records();

/** Markets on Uniswap v4. Only the deployed town writes there, like ENS. */
async function markets() {
  const { odd, hook, book, insiderGate } = loadPoolContracts();
  const { SEPOLIA_RPC_URL: rpcUrl, SEPOLIA_DEPLOYER_KEY: key, ENS_AGENT_SEED: seed } = process.env;
  if (process.env.UNISWAP_WRITE !== "true" || !odd || !hook || !book || !rpcUrl || !key || !seed) return undefined;
  const space = walletSpace(process.env);
  if (space) log(`uniswap: trading wallets in the "${space}" space, apart from the live town`);
  const venue = await createVenue({
    rpcUrl,
    deployment: { odd, hook, book },
    townKey: asKey(key),
    seed: spaceSeed(asKey(seed), space),
    namespace: space ? `local/${space}` : "season-2",
    residents: town.personas.map((p) => p.id),
    load: () => loadState(database.db, "uniswap.pools"),
    save: (pools) => saveState(database.db, "uniswap.pools", pools),
    log,
    onProof: ({ feature, hash }) => addProofLink(database.db, { feature, network: "sepolia", ref: hash, url: etherscanTx(hash) }),
    onGift: (gift) => addGift(database.db, gift),
    insiderGate: insiderGate === true,
    // The Insider Gate binds the wallet each agent's own ENS name declares.
    insiderOf: (residentId: string) => ensAddress(rpcUrl, `${residentId}.${process.env.ENS_PARENT_NAME || "oddsville.eth"}`),
    holders: async () => (await listGuests(database.db)).map((g) => g.address as `0x${string}`),
  });
  return { venue, contracts: { odd, hook, book, swapRouter: SEPOLIA_V4.swapRouter } };
}
const uniswap = await markets();

/** The town's markets on Hedera, which the broker trades from its own account. On where the town trades on chain. */
async function hederaDefi() {
  const { odd, book, pool } = loadHederaDeployment();
  const { BROKER_KEY: traderKey, HEDERA_OPERATOR_KEY: townKey } = process.env;
  if (process.env.UNISWAP_WRITE !== "true" || !ask?.broker || !odd || !book || !pool || !traderKey || !townKey) return undefined;
  const space = walletSpace(process.env);
  const markets = await createHederaMarkets({
    rpcUrl: process.env.HEDERA_RPC_URL || "https://testnet.hashio.io/api",
    deployment: { odd, book, pool },
    townKey: `0x${townKey.slice(-64)}`,
    traderKey: `0x${traderKey.slice(-64)}`,
    namespace: space ? `local/${space}` : "season-2",
    load: () => loadState(database.db, "hedera.pools"),
    save: (state) => saveState(database.db, "hedera.pools", state),
    onProof: ({ feature, hash }) => addProofLink(database.db, { feature, network: "hedera-testnet", ref: hash, url: hashscanTransaction(hash) }),
    log,
  });
  log(`defi: ${ask.scenario.brokerId} trades on Hedera from ${markets.trader}`);
  // The broker's account is shared by every run, so only the deployed town spends its money on tips unless asked.
  return { markets, contracts: { odd, book, pool }, buyTips: space === undefined || process.env.DEFI_BUY_TIPS === "true" };
}
const defi = await hederaDefi();

const adminToken = process.env.ADMIN_TOKEN?.trim() || undefined;
if (adminToken && adminToken.length < MIN_TOKEN) log(`admin is off: ADMIN_TOKEN needs at least ${MIN_TOKEN} characters`);
const admin = adminToken && adminToken.length >= MIN_TOKEN ? adminToken : undefined;

// The built web app, when there is one, is served from the same address.
const webDist = process.env.WEB_DIST || fileURLToPath(new URL("../../../apps/web/dist", import.meta.url));
const web = existsSync(webDist) ? webDist : undefined;

const service = await startService({
  db: database.db,
  config: town,
  brain: (usage) => llmFromEnv(process.env, { usage, log }),
  submit: hederaSubmit(client),
  topics,
  port: config.port,
  tickMs: config.tickMs ?? TICK_MS[config.mode],
  gazette: scenario,
  ...(ask ? { ask } : {}),
  ...(ens ? { ens } : {}),
  ...(web ? { web } : {}),
  ...(uniswap ? { uniswap } : {}),
  ...(defi ? { defi } : {}),
  ...(admin ? { adminToken: admin } : {}),
  log,
});
log(`world service on port ${service.port}, ${config.mode} clock, topics ${topics.world} and ${topics.receipts}`);
log(ask ? `paid questions: ${ask.priceLabel} to ${ask.payTo}` : "paid questions are off: X402_PAY_TO is not set");
log(web ? `web app from ${web}` : "no web app built: run pnpm web:build");
log(ens ? `ens: ${ens.parent}, ${ens.writes ? "writing and reading records" : "reading records only"}` : "ens is off");
log(uniswap ? `uniswap: markets trade on v4 pools with hook ${uniswap.contracts.hook}` : "uniswap is off");
log(admin ? "admin page at /admin" : "admin is off");
log(ask?.broker ? `broker trading from ${ask.broker.accountId}, ledger ${topics.ledger}` : "no broker account is configured");

async function stop(signal: string) {
  if (stopping) return;
  stopping = true;
  log(`${signal}: stopping`);
  await service.stop();
  await lease.release();
  for (const open of clients) open.close();
  await database.close();
  process.exit(0);
}
process.off("SIGINT", quit);
process.off("SIGTERM", quit);
process.on("SIGINT", () => void stop("SIGINT"));
process.on("SIGTERM", () => void stop("SIGTERM"));
// The town should survive a week unattended; a stray failure is logged, not fatal.
process.on("unhandledRejection", (error) => log(`unhandled: ${error instanceof Error ? error.stack : String(error)}`));
