import { AccountCreateTransaction, Client, Hbar, PrivateKey, TokenAssociateTransaction, TransferTransaction } from "@hiero-ledger/sdk";
import { readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";

const FILE = new URL("../residents.testnet.json", import.meta.url);

/** Each founding resident's own Hedera testnet account, by resident id. Public, so it is committed. */
export const ResidentAccounts = z.record(z.string(), z.string().regex(/^0\.0\.\d+$/));
export type ResidentAccounts = z.infer<typeof ResidentAccounts>;

export function loadResidentAccounts(): ResidentAccounts {
  try {
    return ResidentAccounts.parse(JSON.parse(readFileSync(FILE, "utf8")));
  } catch {
    return {};
  }
}

export const saveResidentAccounts = (accounts: ResidentAccounts) => writeFileSync(FILE, `${JSON.stringify(accounts, null, 2)}\n`);

type Mirror = { url: string };

/** The account whose EVM alias is this address, if Hedera has one. */
export async function accountByAlias({ url }: Mirror, evmAddress: string): Promise<string | undefined> {
  const response = await fetch(`${url}/api/v1/accounts/${evmAddress}`);
  if (response.status === 404) return undefined;
  const body = z.object({ account: z.string() }).safeParse(await response.json());
  return body.success ? body.data.account : undefined;
}

export async function tokenBalance({ url }: Mirror, accountId: string, tokenId: string): Promise<bigint | undefined> {
  const response = await fetch(`${url}/api/v1/accounts/${accountId}/tokens?token.id=${tokenId}`);
  const body = z.object({ tokens: z.array(z.object({ balance: z.number() })) }).parse(await response.json());
  const [token] = body.tokens;
  return token ? BigInt(token.balance) : undefined;
}

type Ensure = {
  client: Client;
  mirror: Mirror;
  /** The resident's secp256k1 key: the same key as their EVM wallet, so the account's alias is their ENS address. */
  keyHex: string;
  evmAddress: string;
  operatorId: string;
  hbar: number;
  usdc: { tokenId: string; float: bigint };
  log: (message: string) => void;
};

/**
 * Makes sure a resident has a funded Hedera account: created with their wallet key as its alias if missing,
 * linked to USDC, and topped up to a small USDC float for refunds. Safe to run again.
 */
export async function ensureResidentAccount({ client, mirror, keyHex, evmAddress, operatorId, hbar, usdc, log }: Ensure): Promise<string> {
  const key = PrivateKey.fromStringECDSA(keyHex.replace(/^0x/, ""));
  let accountId = await accountByAlias(mirror, evmAddress);
  if (!accountId) {
    const response = await new AccountCreateTransaction()
      .setECDSAKeyWithAlias(key.publicKey)
      .setInitialBalance(new Hbar(hbar))
      .setMaxAutomaticTokenAssociations(-1)
      .execute(client);
    const receipt = await response.getReceipt(client);
    if (!receipt.accountId) throw new Error("Hedera returned no account id");
    accountId = receipt.accountId.toString();
    log(`created ${accountId} for ${evmAddress}: ${response.transactionId.toString()}`);
    await new Promise((done) => setTimeout(done, 8000)); // let the mirror node catch up
  }
  let held = await tokenBalance(mirror, accountId, usdc.tokenId);
  if (held === undefined) {
    const linking = await new TokenAssociateTransaction().setAccountId(accountId).setTokenIds([usdc.tokenId]).freezeWith(client).sign(key);
    await (await linking.execute(client)).getReceipt(client);
    log(`linked ${accountId} to USDC`);
    held = 0n;
  }
  if (held < usdc.float) {
    const amount = Number(usdc.float - held);
    const transfer = await new TransferTransaction()
      .addTokenTransfer(usdc.tokenId, operatorId, -amount)
      .addTokenTransfer(usdc.tokenId, accountId, amount)
      .execute(client);
    await transfer.getReceipt(client);
    log(`sent ${amount / 1e6} USDC to ${accountId}: ${transfer.transactionId.toString()}`);
  }
  return accountId;
}

/**
 * Sends a token from a resident's own account, signed with their key; they pay the fee too.
 * Returns the transaction id, as HashScan shows it.
 */
export async function sendFromResident(input: { accountId: string; keyHex: string; to: string; tokenId: string; amount: bigint }): Promise<string> {
  const key = PrivateKey.fromStringECDSA(input.keyHex.replace(/^0x/, ""));
  const client = Client.forTestnet().setOperator(input.accountId, key);
  try {
    const amount = Number(input.amount);
    const response = await new TransferTransaction()
      .addTokenTransfer(input.tokenId, input.accountId, -amount)
      .addTokenTransfer(input.tokenId, input.to, amount)
      .execute(client);
    const receipt = await response.getReceipt(client);
    if (receipt.status.toString() !== "SUCCESS") throw new Error(`refund ${response.transactionId.toString()} ended ${receipt.status.toString()}`);
    return response.transactionId.toString();
  } finally {
    client.close();
  }
}
