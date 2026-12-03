/**
 * Creates the custodial demo payer (visitors' questions are paid from it) and links it to test
 * USDC. Safe to run again. The receiver is the operator account unless X402_PAY_TO says otherwise.
 */
import { addProofLink, openDb } from "@oddsville/db";
import {
  AccountCreateTransaction,
  Hbar,
  PrivateKey,
  TokenAssociateTransaction,
} from "@hiero-ledger/sdk";
import { readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { hederaConfig } from "./config";
import { setEnvValue } from "./env-file";
import { hashscanAccount, NETWORK } from "./links";
import { hederaClient } from "./submit";

const STARTING_HBAR = 5;
const USDC = "0.0.429274";

const envFile = new URL("../../../.env", import.meta.url);
const save = (key: string, value: string) =>
  writeFileSync(envFile, setEnvValue(readFileSync(envFile, "utf8"), key, value));

const { operatorId, operatorKey } = hederaConfig(process.env);
const env = z
  .object({ DATABASE_URL: z.string().min(1), DEMO_PAYER_ID: z.string().optional(), DEMO_PAYER_KEY: z.string().optional(), X402_PAY_TO: z.string().optional() })
  .parse(process.env);
const mirror = process.env.HEDERA_MIRROR_URL || "https://testnet.mirrornode.hedera.com";

async function associated(accountId: string): Promise<boolean> {
  const response = await fetch(`${mirror}/api/v1/accounts/${accountId}/tokens?token.id=${USDC}`);
  const body = z.object({ tokens: z.array(z.unknown()) }).parse(await response.json());
  return body.tokens.length > 0;
}

const database = openDb(env.DATABASE_URL);
await database.migrate();
const client = hederaClient(operatorId, operatorKey);
try {
  let payerId = env.DEMO_PAYER_ID ?? "";
  let payerKey = env.DEMO_PAYER_KEY ?? "";
  if (!payerId) {
    const key = payerKey ? PrivateKey.fromStringECDSA(payerKey) : PrivateKey.generateECDSA();
    payerKey = `0x${key.toStringRaw()}`;
    // The key is saved before the account exists, so it cannot be lost afterwards.
    save("DEMO_PAYER_KEY", payerKey);
    const response = await new AccountCreateTransaction()
      .setECDSAKeyWithAlias(key.publicKey)
      .setInitialBalance(new Hbar(STARTING_HBAR))
      .setMaxAutomaticTokenAssociations(-1)
      .execute(client);
    const { accountId } = await response.getReceipt(client);
    if (!accountId) throw new Error("Hedera returned no account id");
    payerId = accountId.toString();
    save("DEMO_PAYER_ID", payerId);
    console.log(`created demo payer ${payerId} with ${STARTING_HBAR} test HBAR`);
    await new Promise((done) => setTimeout(done, 8000)); // let the mirror node catch up
  }
  if (!(await associated(payerId))) {
    const transaction = new TokenAssociateTransaction().setAccountId(payerId).setTokenIds([USDC]).freezeWith(client);
    const signed = await transaction.sign(PrivateKey.fromStringECDSA(payerKey));
    await (await signed.execute(client)).getReceipt(client);
    console.log(`linked ${payerId} to test USDC ${USDC}`);
  }
  if (!env.X402_PAY_TO) save("X402_PAY_TO", operatorId);
  await addProofLink(database.db, { feature: "x402_payer", network: NETWORK, ref: payerId, url: hashscanAccount(payerId) });
  console.log(`payer ${payerId} ${hashscanAccount(payerId)}`);
  console.log(`receiver ${env.X402_PAY_TO || operatorId}`);
} finally {
  client.close();
  await database.close();
}
