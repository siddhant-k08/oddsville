/**
 * Gives each founding resident their own Hedera testnet account, keyed by their wallet key so the account's EVM
 * alias is the address on their ENS name. Each gets a little HBAR for fees and a small USDC float for refunds.
 * The broker keeps the account it already has. Safe to run again. Usage: pnpm hedera:residents
 */
import { agentAddress, agentKey, asKey } from "@oddsville/ens";
import { heroScenario } from "@oddsville/engine";
import { ensureResidentAccount, hashscanAccount, hederaClient, hederaConfig, loadResidentAccounts, saveResidentAccounts } from "@oddsville/hedera";
import { z } from "zod";

const HBAR = 3;
const USDC = { tokenId: "0.0.429274", float: 400_000n }; // 0.40 test USDC: four wrong tips' refunds

const env = z.object({ ENS_AGENT_SEED: z.string().min(64), BROKER_ID: z.string().optional() }).parse(process.env);
const { operatorId, operatorKey } = hederaConfig(process.env);
const mirror = { url: process.env.HEDERA_MIRROR_URL || "https://testnet.mirrornode.hedera.com" };
const { scenario, config } = heroScenario();
const accounts = loadResidentAccounts();
const client = hederaClient(operatorId, operatorKey);
try {
  for (const { id } of config.personas) {
    if (id === scenario.brokerId && env.BROKER_ID) {
      accounts[id] = env.BROKER_ID;
      continue;
    }
    const keyHex = agentKey(asKey(env.ENS_AGENT_SEED), id);
    const evmAddress = agentAddress(asKey(env.ENS_AGENT_SEED), id).toLowerCase();
    accounts[id] = await ensureResidentAccount({
      client,
      mirror,
      keyHex,
      evmAddress,
      operatorId,
      hbar: HBAR,
      usdc: USDC,
      log: (m) => console.log(`${id}: ${m}`),
    });
    saveResidentAccounts(accounts);
  }
  saveResidentAccounts(accounts);
  for (const [id, account] of Object.entries(accounts)) console.log(`${id} ${account} ${hashscanAccount(account)}`);
} finally {
  client.close();
}
