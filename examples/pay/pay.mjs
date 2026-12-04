// Pays an Oddsville resident for one answer over x402 on Hedera testnet.
//   npm run check                     shows the price and your balance, pays nothing
//   npm run ask -- mara "Question?"   pays and prints the answer with its proof links
import { AccountId, Client, TokenAssociateTransaction, TokenId } from "@hiero-ledger/sdk";
import { x402Client } from "@x402/core/client";
import { decodePaymentRequiredHeader, decodePaymentResponseHeader } from "@x402/core/http";
import { wrapFetchWithPayment } from "@x402/fetch";
import { createClientHederaSigner, PrivateKey } from "@x402/hedera";
import { ExactHederaScheme } from "@x402/hedera/exact/client";

const NETWORK = "hedera:testnet";
const USDC = "0.0.429274";
/** The script never pays more than this for one question: 0.15 test USDC, the dearest any resident asks. */
const MOST = "150000";
const MIRROR = "https://testnet.mirrornode.hedera.com";
const BASE = process.env.ODDSVILLE_URL || "https://oddsville-world.onrender.com";
const RESIDENTS = ["mara", "dev", "priya", "wren", "juno", "hollis"];

const stop = (message) => {
  console.error(message);
  process.exit(1);
};

const args = process.argv.slice(2);
const checkOnly = args.includes("--check");
const [residentId = "mara", question = "What is really going on with the bakery?"] = args.filter((a) => a !== "--check");
if (!RESIDENTS.includes(residentId)) stop(`Pick one of: ${RESIDENTS.join(", ")}`);
if (question.trim().length === 0 || question.length > 280) stop("Ask a question of 1 to 280 characters.");

const accountId = process.env.HEDERA_ACCOUNT_ID?.trim();
const rawKey = process.env.HEDERA_PRIVATE_KEY?.trim();
if (!accountId || !rawKey) stop("Set HEDERA_ACCOUNT_ID and HEDERA_PRIVATE_KEY in .env (see .env.example).");
// A raw ECDSA key is 64 hex characters; anything longer is the DER form the Hedera portal also shows.
const key = rawKey.replace(/^0x/, "").length > 64 ? PrivateKey.fromStringDer(rawKey.replace(/^0x/, "")) : PrivateKey.fromStringECDSA(rawKey);

const dollars = (units) => (Number(units) / 1e6).toFixed(2);
const target = `${BASE}/residents/${residentId}/ask`;
const request = {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ question }),
};

/** Your USDC balance in smallest units, or undefined when the account is not linked to USDC yet. */
async function usdcBalance() {
  const response = await fetch(`${MIRROR}/api/v1/accounts/${accountId}/tokens?token.id=${USDC}`);
  if (!response.ok) stop(`The mirror node does not know account ${accountId} (${response.status}).`);
  const { tokens } = await response.json();
  return tokens[0]?.balance;
}

/** Hedera accounts must opt in to a token before they can hold it. Costs a little test HBAR, once. */
async function linkUsdc() {
  const client = Client.forTestnet().setOperator(AccountId.fromString(accountId), key);
  try {
    const sent = await new TokenAssociateTransaction()
      .setAccountId(accountId)
      .setTokenIds([TokenId.fromString(USDC)])
      .execute(client);
    await sent.getReceipt(client);
    console.log("Linked your account to test USDC.");
  } finally {
    client.close();
  }
}

console.log(`Asking the town at ${BASE} (it may take a minute to wake).`);
const quote = await fetch(target, { ...request, signal: AbortSignal.timeout(90_000) });
const offer = quote.headers.get("payment-required");
if (quote.status !== 402 || !offer) stop(`No price offered (${quote.status}): ${await quote.text()}`);
const [terms] = decodePaymentRequiredHeader(offer).accepts;
console.log(`${residentId} charges ${dollars(terms.amount)} test USDC, paid to ${terms.payTo}.`);

let balance = await usdcBalance();
if (balance === undefined) {
  if (checkOnly) stop("Your account is not linked to test USDC yet. `npm run ask` links it for you.");
  await linkUsdc();
  balance = 0;
}
console.log(`Your balance: ${dollars(balance)} test USDC.`);
if (BigInt(balance) < BigInt(terms.amount)) {
  stop(`Not enough. Get test USDC at https://faucet.circle.com (network: Hedera Testnet, address: ${accountId}).`);
}
if (checkOnly) {
  console.log("Ready to pay. Nothing was spent.");
  process.exit(0);
}

const signer = createClientHederaSigner(accountId, key, { network: NETWORK });
const client = new x402Client()
  .register("hedera:*", new ExactHederaScheme(signer))
  .setSpendControls({ allowedAssets: [{ network: NETWORK, asset: USDC, maxAmountPerPayment: MOST }] });
console.log("Paying. The resident answers, the receipt reaches Hedera, then the payment settles.");
const response = await wrapFetchWithPayment(fetch, client)(target, { ...request, signal: AbortSignal.timeout(180_000) });
const settled = response.headers.get("payment-response");
if (response.status === 409 || response.status === 503) stop(`Busy, you were not charged. Try again in a minute: ${await response.text()}`);
if (!response.ok || !settled) stop(`The payment did not go through (${response.status}): ${(await response.text()).slice(0, 300)}`);

const reply = await response.json();
const { transaction } = decodePaymentResponseHeader(settled);
console.log(`\n${residentId} says: "${reply.answer}"\n`);
console.log(`Receipt (written before you read this): ${reply.receipt.url}`);
console.log(`Your payment: https://hashscan.io/testnet/transaction/${transaction}`);
console.log(`Question id: ${reply.questionId}`);
console.log("Was it true? The town reveals that later, on the same Hedera topic, once the matter is settled.");
