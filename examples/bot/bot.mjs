// A bot that knows one thing about the town: its ENS name. From it the bot finds the agents, checks their record and
// their payment account, buys a money-back tip over x402 on Hedera, and bets on it on Uniswap v4 from its own wallet.
//   npm run look   finds the agents and the open markets; pays and bets nothing
//   npm run bet    does the whole thing
import { x402Client } from "@x402/core/client";
import { decodePaymentRequiredHeader, decodePaymentResponseHeader } from "@x402/core/http";
import { wrapFetchWithPayment } from "@x402/fetch";
import { createClientHederaSigner, PrivateKey } from "@x402/hedera";
import { ExactHederaScheme } from "@x402/hedera/exact/client";
import { appendFileSync } from "node:fs";
import { createPublicClient, createWalletClient, http, maxUint256, parseAbi, parseUnits } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { normalize } from "viem/ens";

const NETWORK = "hedera:testnet";
const USDC = "0.0.429274";
/** The most the bot ever pays for one tip: 0.15 test USDC. */
const MOST = "150000";
const MIRROR = "https://testnet.mirrornode.hedera.com";
const TOWN = process.env.TOWN_NAME?.trim() || "oddsville.eth";
const RPC = process.env.SEPOLIA_RPC_URL?.trim() || "https://ethereum-sepolia-rpc.publicnode.com";
const BET = Math.min(20, Math.max(1, Number(process.env.BET) || 10));
const look = process.argv.includes("--look");

const stop = (message) => {
  console.error(message);
  process.exit(1);
};
const chain = createPublicClient({ chain: sepolia, transport: http(RPC) });
const text = (name, key) => chain.getEnsText({ name: normalize(name), key });
const json = async (url, init) => {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(120_000) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) stop(`${url} answered ${response.status}: ${body.error ?? ""}`);
  return body;
};

// 1. Everything starts at the name.
const [url, listed] = await Promise.all([text(TOWN, "url"), text(TOWN, "oddsville.residents")]);
if (!url || !listed) stop(`${TOWN} does not publish a town: it needs the "url" and "oddsville.residents" records.`);
// TOWN_URL is only for trying the bot against a town running on your own machine.
const base = (process.env.TOWN_URL?.trim() || url).replace(/\/$/, "");
console.log(`${TOWN} runs a town at ${base}`);
const agents = await Promise.all(
  JSON.parse(listed).map(async (id) => {
    const name = `${id}.${TOWN}`;
    const [account, record] = await Promise.all([text(name, "oddsville.hedera"), text(name, "oddsville.tips")]);
    const tips = record ? JSON.parse(record) : { sold: 0, right: 0, wrong: 0, refunded: 0 };
    return { id, name, account, tips };
  }),
);
for (const a of agents) console.log(`  ${a.name}: paid at ${a.account}, tips ${a.tips.sold} sold, ${a.tips.right} right, ${a.tips.wrong} wrong`);

// 2. Which market, and whom to ask: someone the market is about, then the best record.
console.log("Reading the open markets (the town may take a minute to wake).");
const snapshot = await json(`${base}/snapshot`);
const open = snapshot.markets.filter((m) => m.status === "open" && snapshot.pools?.[m.id]);
for (const m of open) console.log(`  ${m.id}: ${m.question} ${Math.round((snapshot.prices?.[m.id] ?? m.openingProbability) * 100)}% yes`);
const market = process.env.MARKET ? open.find((m) => m.id === process.env.MARKET) : open.at(-1);
if (!market) stop("No open market with a pool right now. Try again later.");
const score = (a) => (a.tips.right + 1) / (a.tips.right + a.tips.wrong + 2) + (market.subjects.includes(a.id) ? 1 : 0);

let seller;
let terms;
for (const candidate of [...agents].sort((a, b) => score(b) - score(a))) {
  if (!candidate.account) continue;
  const quote = await fetch(`${base}/residents/${candidate.id}/tips/${market.id}`, { method: "POST", signal: AbortSignal.timeout(90_000) });
  const offer = quote.headers.get("payment-required");
  if (quote.status !== 402 || !offer) continue;
  [terms] = decodePaymentRequiredHeader(offer).accepts;
  // The point of the name: pay only the account the seller's own name declares.
  if (terms.payTo !== candidate.account) stop(`The town asks to pay ${terms.payTo}, but ${candidate.name} says ${candidate.account}. Not paying.`);
  seller = candidate;
  break;
}
if (!seller) stop("Nobody sells a tip on this market right now.");
console.log(`\nChosen: ${seller.name} on "${market.question}", ${Number(terms.amount) / 1e6} test USDC, paid to the account on their name.`);
if (look) stop("Looked only. Nothing was paid or bet.");

// 3. Buy the tip on Hedera.
const accountId = process.env.HEDERA_ACCOUNT_ID?.trim();
const rawKey = process.env.HEDERA_PRIVATE_KEY?.trim()?.replace(/^0x/, "");
if (!accountId || !rawKey) stop("Set HEDERA_ACCOUNT_ID and HEDERA_PRIVATE_KEY in .env (see .env.example).");
const key = rawKey.length > 64 ? PrivateKey.fromStringDer(rawKey) : PrivateKey.fromStringECDSA(rawKey);
const held = (await json(`${MIRROR}/api/v1/accounts/${accountId}/tokens?token.id=${USDC}`)).tokens[0]?.balance;
if (held === undefined || BigInt(held) < BigInt(terms.amount)) {
  stop(`Your account ${accountId} needs test USDC (https://faucet.circle.com, Hedera Testnet). To link USDC to a new account, run examples/pay once.`);
}
const payer = new x402Client()
  .register("hedera:*", new ExactHederaScheme(createClientHederaSigner(accountId, key, { network: NETWORK })))
  .setSpendControls({ allowedAssets: [{ network: NETWORK, asset: USDC, maxAmountPerPayment: MOST }] });
console.log("Buying. The call is sealed on Hedera before it reaches you.");
const response = await wrapFetchWithPayment(fetch, payer)(`${base}/residents/${seller.id}/tips/${market.id}`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: "{}",
  signal: AbortSignal.timeout(180_000),
});
const settled = response.headers.get("payment-response");
if (!response.ok || !settled) stop(`No tip (${response.status}): ${(await response.text()).slice(0, 300)}`);
const tip = await response.json();
console.log(`${seller.id} calls ${tip.call.toUpperCase()}: "${tip.reason}"`);
console.log(`  sealed call: ${tip.receipt.url}`);
console.log(`  payment:     https://hashscan.io/testnet/transaction/${decodePaymentResponseHeader(settled).transaction}`);
console.log("  If the call misses, the price comes back to your account from the seller's.");

// 4. Bet on it, from the bot's own Sepolia wallet.
let privateKey = process.env.SEPOLIA_PRIVATE_KEY?.trim();
if (!privateKey) {
  privateKey = generatePrivateKey();
  appendFileSync(new URL(".env", import.meta.url), `\nSEPOLIA_PRIVATE_KEY=${privateKey}\n`);
  console.log("Made a new Sepolia wallet and saved its key in .env.");
}
const account = privateKeyToAccount(privateKey);
const wallet = createWalletClient({ account, chain: sepolia, transport: http(RPC) });
const venue = await json(`${base}/uniswap`);
const pool = venue.pools[market.id];
const erc20 = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address, address) view returns (uint256)",
  "function approve(address, uint256) returns (bool)",
]);
const book = parseAbi(["function marketOfShare(address) view returns (bytes32)", "function split(bytes32 marketId, uint256 amount)"]);
const router = parseAbi([
  "function swap((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) key, (bool zeroForOne, int256 amountSpecified, uint160 sqrtPriceLimitX96) params, (bool takeClaims, bool settleUsingBurn) testSettings, bytes hookData) payable returns (int256)",
]);
const balance = () => chain.readContract({ address: venue.odd, abi: erc20, functionName: "balanceOf", args: [account.address] });
const units = parseUnits(String(BET), 18);
if ((await balance()) < units || (await chain.getBalance({ address: account.address })) === 0n) {
  console.log(`Asking the town for test gas and ODD for ${account.address}.`);
  await json(`${base}/bot/fund`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ address: account.address }) });
}
async function send(request) {
  const hash = await wallet.writeContract(request);
  const receipt = await chain.waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (receipt.status !== "success") stop(`Reverted: https://sepolia.etherscan.io/tx/${hash}`);
  return hash;
}
async function approve(token, spender) {
  const allowed = await chain.readContract({ address: token, abi: erc20, functionName: "allowance", args: [account.address, spender] });
  if (allowed < units) await send({ address: token, abi: erc20, functionName: "approve", args: [spender, maxUint256] });
}
// YES buys shares with ODD. NO splits ODD into a YES and a NO share, then sells the YES.
let payWith = venue.odd;
if (tip.call === "no") {
  await approve(venue.odd, venue.book);
  const marketId = await chain.readContract({ address: venue.book, abi: book, functionName: "marketOfShare", args: [pool.yes] });
  await send({ address: venue.book, abi: book, functionName: "split", args: [marketId, units] });
  payWith = pool.yes;
}
await approve(payWith, venue.swapRouter);
const zeroForOne = payWith.toLowerCase() === pool.key.currency0.toLowerCase();
const hash = await send({
  address: venue.swapRouter,
  abi: router,
  functionName: "swap",
  args: [
    pool.key,
    { zeroForOne, amountSpecified: -units, sqrtPriceLimitX96: zeroForOne ? 4295128740n : 1461446703485210103287273052203988822378723970341n },
    { takeClaims: false, settleUsingBurn: false },
    "0x",
  ],
});
console.log(`\nBet ${BET} ODD on ${tip.call.toUpperCase()}: https://sepolia.etherscan.io/tx/${hash}`);
console.log("When the market settles, winning shares are paid into your wallet in ODD automatically.");
