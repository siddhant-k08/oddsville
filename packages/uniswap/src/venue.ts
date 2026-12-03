import { agentKey } from "@oddsville/ens";
import type { Market, Side } from "@oddsville/shared";
import {
  createPublicClient,
  createWalletClient,
  decodeErrorResult,
  http,
  maxUint256,
  type Account,
  type Address,
  type Hex,
  type TransactionReceipt,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import {
  erc20Abi,
  hookAbi,
  liquidityRouterAbi,
  poolIdOf,
  poolManagerAbi,
  revertAbi,
  SEPOLIA_V4,
  stateViewAbi,
  swapRouterAbi,
  tokenAbi,
  townToken,
} from "./contracts";
import { bandLimits, bandTicks, FEE, poolPrice, sortPair, sqrtPriceX96, TICK_SPACING, yesFromSqrtPrice } from "./math";
import { plan, Pool, Pools, ready, tradeSize } from "./plan";

const UNIT = 10n ** 18n;
/** Liquidity spread over the YES band: a 10 dollar trade moves a 70% market about 4 points. */
const LIQUIDITY = 400n * UNIT;
const TOWN_YES = 2_000n * UNIT;
const TOWN_DOLLARS = 1_000_000n * UNIT;
const RESIDENT_YES = 50n * UNIT;
const RESIDENT_DOLLARS = 300n * UNIT;
const LOW_DOLLARS = 100n * UNIT;

export type Contracts = { odd: Address; hook: Address };
export type Proof = { feature: "uniswap_pool" | "uniswap_swap" | "uniswap_close"; hash: Hex };

type Options = {
  rpcUrl: string;
  deployment: Contracts;
  townKey: Hex;
  seed: Hex;
  residents: string[];
  load: () => Promise<unknown>;
  save: (pools: Pools) => Promise<void>;
  log: (message: string) => void;
  onProof?: (proof: Proof) => Promise<void> | void;
};

export type TradeResult = { hash: Hex; priceAfter: number; spent: number };

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The town's prediction markets on Uniswap v4: one pool per market, residents trading from their own wallets. */
export async function createVenue(options: Options) {
  const { deployment, log } = options;
  const transport = http(options.rpcUrl);
  const client = createPublicClient({ chain: sepolia, transport });
  const town = privateKeyToAccount(options.townKey);
  const walletOf = (account: Account) => createWalletClient({ account, chain: sepolia, transport });
  const townWallet = walletOf(town);
  const residentAccount = (residentId: string) => privateKeyToAccount(agentKey(options.seed, residentId));
  let pools = Pools.parse((await options.load()) ?? {});
  const prices: Record<string, number> = {};

  // One chain job at a time keeps the town wallet's nonces in order.
  let queue: Promise<unknown> = Promise.resolve();
  const exclusive = <T>(job: () => Promise<T>): Promise<T> => {
    const run = queue.then(job, job);
    queue = run.catch(() => undefined);
    return run;
  };

  async function confirm(pending: Promise<Hex>, label: string): Promise<TransactionReceipt> {
    const hash = await pending;
    const receipt = await client.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") throw new Error(`${label} reverted: ${hash}`);
    return receipt;
  }

  async function update(marketId: string, change: Partial<Pool>): Promise<Pool> {
    const next = Pool.parse({ ...pools[marketId], ...change });
    pools = { ...pools, [marketId]: next };
    await options.save(pools);
    return next;
  }

  const balanceOf = (token: Address, owner: Address) =>
    client.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [owner] });

  async function approveOnce(account: Account, token: Address, spender: Address) {
    const allowance = await client.readContract({ address: token, abi: erc20Abi, functionName: "allowance", args: [account.address, spender] });
    if (allowance > UNIT * UNIT) return;
    await confirm(walletOf(account).writeContract({ address: token, abi: erc20Abi, functionName: "approve", args: [spender, maxUint256] }), "approve");
  }

  async function mint(token: Address, to: Address, amount: bigint) {
    await confirm(townWallet.writeContract({ address: token, abi: tokenAbi, functionName: "mint", args: [to, amount] }), "mint");
  }

  async function topUpDollars(owner: Address, floor: bigint, amount: bigint) {
    if ((await balanceOf(deployment.odd, owner)) < floor) await mint(deployment.odd, owner, amount);
  }

  async function openPool(market: Market) {
    let pool = pools[market.id];
    if (!pool) {
      const receipt = await confirm(
        townWallet.deployContract({
          abi: tokenAbi,
          bytecode: townToken.bytecode,
          args: [`Oddsville YES ${market.id}`, `YES-${market.id}`, town.address],
        }),
        "deploy YES",
      );
      const yes = receipt.contractAddress;
      if (!yes) throw new Error("the YES token has no address");
      const [currency0, currency1] = sortPair(yes, deployment.odd);
      const key = { currency0, currency1, fee: FEE, tickSpacing: TICK_SPACING, hooks: deployment.hook };
      pool = await update(market.id, { marketId: market.id, yes, yesIsToken0: same(currency0, yes), key, poolId: poolIdOf(key) });
      log(`uniswap: YES token for ${market.id} at ${yes}`);
    }
    const { key, yes, yesIsToken0 } = pool;
    if (!key) throw new Error(`pool for ${market.id} has no key`);
    if (!pool.initialized) {
      await mint(yes, town.address, TOWN_YES);
      const price = sqrtPriceX96(poolPrice(market.openingProbability, yesIsToken0));
      const receipt = await confirm(
        townWallet.writeContract({ address: SEPOLIA_V4.poolManager, abi: poolManagerAbi, functionName: "initialize", args: [key, price] }),
        "initialize",
      );
      pool = await update(market.id, { initialized: true, openedTx: receipt.transactionHash });
      await options.onProof?.({ feature: "uniswap_pool", hash: receipt.transactionHash });
      log(`uniswap: pool for ${market.id} opened at ${Math.round(market.openingProbability * 100)}%: ${receipt.transactionHash}`);
    }
    if (!pool.liquidity) {
      await topUpDollars(town.address, TOWN_DOLLARS / 10n, TOWN_DOLLARS);
      await approveOnce(town, yes, SEPOLIA_V4.liquidityRouter);
      await approveOnce(town, deployment.odd, SEPOLIA_V4.liquidityRouter);
      const { lower, upper } = bandTicks(yesIsToken0);
      const params = { tickLower: lower, tickUpper: upper, liquidityDelta: LIQUIDITY, salt: `0x${"0".repeat(64)}` as Hex };
      await confirm(
        townWallet.writeContract({ address: SEPOLIA_V4.liquidityRouter, abi: liquidityRouterAbi, functionName: "modifyLiquidity", args: [key, params, "0x"] }),
        "add liquidity",
      );
      pool = await update(market.id, { liquidity: true });
    }
    for (const residentId of options.residents.filter((id) => !pool?.funded.includes(id))) {
      const account = residentAccount(residentId);
      await mint(yes, account.address, RESIDENT_YES);
      await topUpDollars(account.address, LOW_DOLLARS, RESIDENT_DOLLARS);
      await approveOnce(account, yes, SEPOLIA_V4.swapRouter);
      await approveOnce(account, deployment.odd, SEPOLIA_V4.swapRouter);
      pool = await update(market.id, { funded: [...(pool?.funded ?? []), residentId] });
    }
  }

  async function closePool(market: Market, hederaRef: string) {
    const pool = pools[market.id];
    if (!ready(pool)) return;
    const receipt = await confirm(
      townWallet.writeContract({ address: deployment.hook, abi: hookAbi, functionName: "close", args: [pool.key, hederaRef] }),
      "close",
    );
    await update(market.id, { closedTx: receipt.transactionHash });
    await options.onProof?.({ feature: "uniswap_close", hash: receipt.transactionHash });
    log(`uniswap: ${market.id} closed after Hedera ${hederaRef}: ${receipt.transactionHash}`);
  }

  async function priceOf(pool: Pool): Promise<number | undefined> {
    if (!ready(pool)) return undefined;
    const [sqrt] = await client.readContract({ address: SEPOLIA_V4.stateView, abi: stateViewAbi, functionName: "getSlot0", args: [pool.poolId] });
    return sqrt === 0n ? undefined : yesFromSqrtPrice(sqrt, pool.yesIsToken0);
  }

  function swapArgs(pool: Pool & { key: NonNullable<Pool["key"]> }, payWith: Address, amount: bigint) {
    const zeroForOne = same(payWith, pool.key.currency0);
    const limits = bandLimits(pool.yesIsToken0);
    return [
      pool.key,
      { zeroForOne, amountSpecified: -amount, sqrtPriceLimitX96: zeroForOne ? limits.low : limits.high },
      { takeClaims: false, settleUsingBurn: false },
      "0x",
    ] as const;
  }

  return {
    /** Opens pools for new markets and closes those whose closing event Hedera has confirmed. */
    sync: (markets: Market[], closingRef: (marketId: string) => Promise<string | undefined>) =>
      exclusive(async () => {
        const { open, close } = plan(markets, pools);
        for (const market of open) {
          try {
            await openPool(market);
          } catch (error) {
            log(`uniswap: could not open ${market.id}: ${error instanceof Error ? error.message : String(error)}`);
          }
        }
        for (const market of close) {
          const ref = await closingRef(market.id);
          if (ref) await closePool(market, ref);
        }
      }),
    /** A resident's bet: YES spends dollars on shares, NO sells shares for dollars. */
    trade: (trade: { residentId: string; marketId: string; side: Side; amount: number }) =>
      exclusive(async (): Promise<TradeResult | undefined> => {
        const pool = pools[trade.marketId];
        if (!ready(pool) || pool.closedTx || !options.residents.includes(trade.residentId)) return undefined;
        const account = residentAccount(trade.residentId);
        const payWith = trade.side === "yes" ? deployment.odd : pool.yes;
        const amount = tradeSize(trade.amount, await balanceOf(payWith, account.address));
        if (amount === 0n) return undefined;
        const receipt = await confirm(
          walletOf(account).writeContract({ address: SEPOLIA_V4.swapRouter, abi: swapRouterAbi, functionName: "swap", args: swapArgs(pool, payWith, amount) }),
          "swap",
        );
        const priceAfter = await priceOf(pool);
        if (priceAfter === undefined) throw new Error(`no price for ${trade.marketId}`);
        prices[trade.marketId] = priceAfter;
        await options.onProof?.({ feature: "uniswap_swap", hash: receipt.transactionHash });
        return { hash: receipt.transactionHash, priceAfter, spent: Number(amount / 10n ** 12n) / 1e6 };
      }),
    /** Reads every pool's price: the town's odds. */
    async readPrices() {
      for (const pool of Object.values(pools)) {
        const price = await priceOf(pool).catch(() => undefined);
        if (price !== undefined) prices[pool.marketId] = price;
      }
      return { ...prices };
    },
    prices: () => ({ ...prices }),
    pools: () => structuredClone(pools),
    /**
     * Sends a swap into a closed market without checking first, so the refusal is recorded on chain.
     * Returns the transaction and the hook's error, decoded.
     */
    tryClosed: (marketId: string, residentId: string) =>
      exclusive(async () => {
        const pool = pools[marketId];
        if (!ready(pool)) throw new Error(`no pool for ${marketId}`);
        const account = residentAccount(residentId);
        const args = swapArgs(pool, deployment.odd, UNIT);
        const reason = await client
          .simulateContract({ account, address: SEPOLIA_V4.swapRouter, abi: swapRouterAbi, functionName: "swap", args })
          .then(() => "none: the swap would succeed")
          .catch((error: unknown) => describeRevert(error));
        const hash = await walletOf(account).writeContract({
          address: SEPOLIA_V4.swapRouter,
          abi: swapRouterAbi,
          functionName: "swap",
          args,
          gas: 300_000n,
        });
        const receipt = await client.waitForTransactionReceipt({ hash });
        return { hash, status: receipt.status, reason };
      }),
  };
}
export type Venue = Awaited<ReturnType<typeof createVenue>>;

/** Unwraps the PoolManager's WrappedError to the hook's own error. */
export function describeRevert(error: unknown): string {
  let data: Hex | undefined;
  for (let cause = error as { data?: unknown; cause?: unknown } | undefined; cause; cause = cause.cause as typeof cause) {
    if (typeof cause.data === "string" && cause.data.startsWith("0x")) data = cause.data as Hex;
    else if (cause.data && typeof cause.data === "object" && "data" in cause.data) data = (cause.data as { data: Hex }).data;
    if (data) break;
  }
  if (!data) return error instanceof Error ? error.message.split("\n")[0] ?? "unknown" : String(error);
  try {
    const outer = decodeErrorResult({ abi: revertAbi, data });
    if (outer.errorName !== "WrappedError") return outer.errorName;
    const inner = decodeErrorResult({ abi: revertAbi, data: outer.args[2] });
    return `${inner.errorName}(${inner.args.join(", ")})`;
  } catch {
    return data;
  }
}
