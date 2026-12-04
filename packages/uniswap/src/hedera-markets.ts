import type { Market, Side } from "@oddsville/shared";
import { createPublicClient, createWalletClient, http, maxUint256, parseEther, type Account, type Address, type Hex, type TransactionReceipt } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { hederaTestnet } from "viem/chains";
import { z } from "zod";
import { bookAbi, bookIdOf, erc20Abi, OUTCOME, poolAbi, tokenAbi } from "./contracts";

const UNIT = 10n ** 18n;
/** The pool's YES side; its ODD side is this times the opening price. A 20 ODD trade moves a cheap market a few points. */
const SEED_YES = 1_000n;
/** What the agent starts with, and the gas it is kept at. On Hedera's EVM 1 HBAR is 1e18 wei. */
const TRADER_DOLLARS = 200n * UNIT;
const LOW_GAS = parseEther("2");
const TOP_UP_GAS = parseEther("3");
const WEI_PER_TINYBAR = 10n ** 10n;
const CONFIRM = { timeout: 120_000, pollingInterval: 3_000 };

const Hash = z.string().regex(/^0x[0-9a-fA-F]{64}$/) as unknown as z.ZodType<Hex>;
const Address = z.string().regex(/^0x[0-9a-fA-F]{40}$/) as unknown as z.ZodType<`0x${string}`>;

export const HederaPool = z.object({
  marketId: z.string(),
  yes: Address,
  no: Address,
  openedTx: Hash.optional(),
  settledTx: Hash.optional(),
});
export type HederaPool = z.infer<typeof HederaPool>;
export const HederaState = z.object({ funded: z.boolean().default(false), pools: z.record(z.string(), HederaPool).default({}) });
export type HederaState = z.infer<typeof HederaState>;

export type HederaProof = { feature: "hedera_market" | "hedera_swap" | "hedera_settle" | "hedera_redeem" | "hedera_gas"; hash: Hex };

type Options = {
  rpcUrl: string;
  deployment: { odd: Address; book: Address; pool: Address };
  /** The town's key: it mints, opens and settles. */
  townKey: Hex;
  /** The trading agent's key: its own Hedera account. */
  traderKey: Hex;
  namespace: string;
  load: () => Promise<unknown>;
  save: (state: HederaState) => Promise<void>;
  onProof?: (proof: HederaProof) => Promise<void> | void;
  log: (message: string) => void;
};

/** Which open markets still need a pool, and which decided ones still need settling. */
export function hederaPlan(markets: Market[], state: HederaState) {
  const decided = (m: Market) => m.status === "resolved" || (m.status === "closed" && m.cancelled === true);
  return {
    open: markets.filter((m) => m.status === "open" && !state.pools[m.id]?.openedTx),
    settle: markets.filter((m) => decided(m) && state.pools[m.id]?.openedTx && !state.pools[m.id]?.settledTx),
  };
}

const whole = (units: bigint) => Number(units / 10n ** 14n) / 1e4;

/** The town's markets on Hedera's EVM, and the one agent that trades them from its own account. */
export async function createHederaMarkets(options: Options) {
  const { deployment, log } = options;
  const transport = http(options.rpcUrl);
  const client = createPublicClient({ chain: hederaTestnet, transport });
  const town = privateKeyToAccount(options.townKey);
  const trader = privateKeyToAccount(options.traderKey);
  const walletOf = (account: Account) => createWalletClient({ account, chain: hederaTestnet, transport });
  let state = HederaState.parse((await options.load()) ?? {});
  const id = (marketId: string) => bookIdOf(marketId, options.namespace);

  // One transaction at a time: the relay is rate limited and each wallet's nonces must stay in order.
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(job: () => Promise<T>): Promise<T> => {
    const run = queue.then(job, job);
    queue = run.catch(() => undefined);
    return run;
  };

  async function confirm(send: () => Promise<Hex>, label: string, feature?: HederaProof["feature"]): Promise<TransactionReceipt> {
    const hash = await send();
    const receipt = await client.waitForTransactionReceipt({ hash, ...CONFIRM });
    if (receipt.status !== "success") throw new Error(`${label} reverted: ${hash}`);
    if (feature) await options.onProof?.({ feature, hash });
    return receipt;
  }

  const balanceOf = (token: Address, owner: Address) => client.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [owner] });

  async function approveOnce(account: Account, token: Address, spender: Address) {
    const allowance = await client.readContract({ address: token, abi: erc20Abi, functionName: "allowance", args: [account.address, spender] });
    if (allowance > UNIT * UNIT) return;
    await confirm(() => walletOf(account).writeContract({ address: token, abi: erc20Abi, functionName: "approve", args: [spender, maxUint256] }), "approve");
  }

  const mint = (to: Address, amount: bigint) =>
    confirm(() => walletOf(town).writeContract({ address: deployment.odd, abi: tokenAbi, functionName: "mint", args: [to, amount] }), "mint");

  async function save(change: Partial<HederaState>) {
    state = { ...state, ...change };
    await options.save(state);
  }
  const savePool = (pool: HederaPool) => save({ pools: { ...state.pools, [pool.marketId]: pool } });

  async function readShares(marketId: string) {
    const [yes, no] = await client.readContract({ address: deployment.book, abi: bookAbi, functionName: "markets", args: [id(marketId)] });
    return { yes, no };
  }

  async function openMarket(market: Market) {
    let shares = await readShares(market.id);
    if (/^0x0+$/.test(shares.yes)) {
      await confirm(() => walletOf(town).writeContract({ address: deployment.book, abi: bookAbi, functionName: "create", args: [id(market.id), market.id] }), "create", "hedera_market");
      shares = await readShares(market.id);
    }
    let pool: HederaPool = state.pools[market.id] ?? { marketId: market.id, ...shares };
    await savePool(pool);
    const [, reserve] = await client.readContract({ address: deployment.pool, abi: poolAbi, functionName: "pools", args: [id(market.id)] });
    if (reserve === 0n) {
      const yesAmount = SEED_YES * UNIT;
      const oddAmount = SEED_YES * BigInt(Math.round(market.openingProbability * 10_000)) * 10n ** 14n;
      await mint(town.address, yesAmount + oddAmount);
      await approveOnce(town, deployment.odd, deployment.book);
      await approveOnce(town, deployment.odd, deployment.pool);
      await confirm(() => walletOf(town).writeContract({ address: deployment.book, abi: bookAbi, functionName: "split", args: [id(market.id), yesAmount] }), "split");
      await approveOnce(town, shares.yes, deployment.pool);
      const opened = await confirm(
        () => walletOf(town).writeContract({ address: deployment.pool, abi: poolAbi, functionName: "open", args: [id(market.id), yesAmount, oddAmount] }),
        "open",
        "hedera_market",
      );
      pool = { ...pool, openedTx: opened.transactionHash };
      log(`hedera: pool for ${market.id} opened at ${Math.round(market.openingProbability * 100)}%: ${opened.transactionHash}`);
    } else pool = { ...pool, openedTx: pool.openedTx ?? (`0x${"0".repeat(64)}` as Hex) };
    await savePool(pool);
  }

  async function settle(market: Market, hederaRef: string) {
    const pool = state.pools[market.id];
    if (!pool) return;
    const current = await client.readContract({ address: deployment.book, abi: bookAbi, functionName: "outcomeOf", args: [id(market.id)] });
    let hash: Hex = `0x${"0".repeat(64)}`;
    if (current === OUTCOME.open) {
      const outcome = market.cancelled ? OUTCOME.void : market.outcome === "yes" ? OUTCOME.yes : OUTCOME.no;
      const receipt = await confirm(
        () => walletOf(town).writeContract({ address: deployment.book, abi: bookAbi, functionName: "settle", args: [id(market.id), outcome, hederaRef] }),
        "settle",
        "hedera_settle",
      );
      hash = receipt.transactionHash;
      log(`hedera: ${market.id} settled after ${hederaRef}: ${hash}`);
    }
    if ((await balanceOf(pool.yes, trader.address)) + (await balanceOf(pool.no, trader.address)) > 0n) {
      await confirm(() => walletOf(town).writeContract({ address: deployment.book, abi: bookAbi, functionName: "redeem", args: [id(market.id), trader.address] }), "redeem", "hedera_redeem");
    }
    await savePool({ ...pool, settledTx: hash });
  }

  /** Gas and, once, starting dollars for the agent. */
  async function fund() {
    if ((await client.getBalance({ address: trader.address })) < LOW_GAS) {
      await confirm(() => walletOf(town).sendTransaction({ to: trader.address, value: TOP_UP_GAS }), "gas", "hedera_gas");
    }
    if (!state.funded) {
      await mint(trader.address, TRADER_DOLLARS);
      await save({ funded: true });
    }
    await approveOnce(trader, deployment.odd, deployment.pool);
    await approveOnce(trader, deployment.odd, deployment.book);
  }

  const priceOf = async (marketId: string) =>
    whole(await client.readContract({ address: deployment.pool, abi: poolAbi, functionName: "price", args: [id(marketId)] }));

  return {
    trader: trader.address,
    pools: () => structuredClone(state.pools),
    ready: (marketId: string) => Boolean(state.pools[marketId]?.openedTx && !state.pools[marketId]?.settledTx),
    price: priceOf,
    sync: (markets: Market[], deciding: (market: Market) => Promise<string | undefined>) =>
      serial(async () => {
        const plan = hederaPlan(markets, state);
        for (const market of plan.open) {
          await openMarket(market).catch((error: unknown) => log(`hedera: could not open ${market.id}: ${error instanceof Error ? error.message.slice(0, 200) : String(error)}`));
        }
        for (const market of plan.settle) {
          const ref = await deciding(market);
          if (ref) await settle(market, ref);
        }
      }),
    /** The agent's dollars and its shares in one market, funding it first if needed. */
    wallet: (marketId: string) =>
      serial(async () => {
        await fund();
        const pool = state.pools[marketId];
        const dollars = whole(await balanceOf(deployment.odd, trader.address));
        if (!pool) return { dollars, yes: 0, no: 0 };
        return { dollars, yes: whole(await balanceOf(pool.yes, trader.address)), no: whole(await balanceOf(pool.no, trader.address)) };
      }),
    /** One trade from the agent's account. YES buys shares; NO splits ODD in the book and sells the YES half. */
    trade: (marketId: string, side: Side, amount: number) =>
      serial(async () => {
        const pool = state.pools[marketId];
        if (!pool) throw new Error(`no Hedera pool for ${marketId}`);
        await fund();
        const units = BigInt(Math.floor(amount)) * UNIT;
        let gas = 0n;
        const spent = (r: TransactionReceipt) => (gas += r.gasUsed * r.effectiveGasPrice);
        if (side === "no") {
          spent(await confirm(() => walletOf(trader).writeContract({ address: deployment.book, abi: bookAbi, functionName: "split", args: [id(marketId), units] }), "split"));
          await approveOnce(trader, pool.yes, deployment.pool);
        }
        const call = { account: trader, address: deployment.pool, abi: poolAbi, functionName: side === "yes" ? "buyYes" : "sellYes" } as const;
        const { result } = await client.simulateContract({ ...call, args: [id(marketId), units, 0n] });
        // Refused if the price moves more than 2% against the trade between the check and the swap.
        const minimum = (result * 98n) / 100n;
        const receipt = await confirm(() => walletOf(trader).writeContract({ ...call, args: [id(marketId), units, minimum] }), "swap", "hedera_swap");
        spent(receipt);
        return { hash: receipt.transactionHash, priceAfter: await priceOf(marketId), gasTinybars: gas / WEI_PER_TINYBAR };
      }),
  };
}
export type HederaMarkets = Awaited<ReturnType<typeof createHederaMarkets>>;
