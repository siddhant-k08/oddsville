import { agentKey } from "@oddsville/ens";
import type { Market, Side } from "@oddsville/shared";
import {
  createPublicClient,
  createWalletClient,
  decodeErrorResult,
  encodePacked,
  http,
  keccak256,
  maxUint256,
  parseEther,
  type Account,
  type Address,
  type Hex,
  type TransactionReceipt,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import {
  bookAbi,
  bookIdOf,
  erc20Abi,
  hookAbi,
  liquidityRouterAbi,
  poolIdOf,
  poolManagerAbi,
  revertAbi,
  SEPOLIA_V4,
  stateViewAbi,
  swapRouterAbi,
  OUTCOME,
  tokenAbi,
} from "./contracts";
import { bandLimits, bandTicks, FEE, poolPrice, quoteYes, sortPair, sqrtPriceX96, TICK_SPACING, yesFromSqrtPrice } from "./math";
import { plan, Pool, Pools, ready, tradeSize } from "./plan";

const UNIT = 10n ** 18n;
/** Liquidity spread over the YES band: a 10 dollar trade moves a 70% market about 4 points. */
const LIQUIDITY = 400n * UNIT;
/** Dollars the town splits into YES and NO to seed each pool; it keeps the NO side. */
const TOWN_YES = 2_000n * UNIT;
const TOWN_DOLLARS = 1_000_000n * UNIT;
const RESIDENT_DOLLARS = 300n * UNIT;
const LOW_DOLLARS = 100n * UNIT;
/** What a visitor gets: dollars to bet with, and gas. */
export const GUEST_DOLLARS = 100n * UNIT;
const GUEST_GAS = parseEther("0.001");
const LOW_GAS = parseEther("0.0004");
/** The pool's liquidity in whole tokens, for quotes. */
const LIQUIDITY_TOKENS = Number(LIQUIDITY / UNIT);

export type Contracts = { odd: Address; hook: Address; book: Address };
export type Proof = {
  feature: "uniswap_pool" | "uniswap_swap" | "uniswap_close" | "uniswap_insiders" | "market_split" | "market_settle" | "market_redeem";
  hash: Hex;
};
/** A token the town gave away: "odd" for the dollar. */
export type Gift = { owner: Address; asset: string; amount: bigint };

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
  onGift?: (gift: Gift) => Promise<void> | void;
  /** Keeps this run's markets apart from other runs' in the shared MarketBook, e.g. "season-2". */
  namespace: string;
  /** The wallet on an agent's ENS name, for the Insider Gate; the derived wallet when the name has none. */
  insiderOf?: (residentId: string) => Promise<Address | undefined>;
  /** Whether this run's hook has the Insider Gate (pools made with an older hook do not). */
  insiderGate?: boolean;
  /** Visitor wallets, so a settled market pays them out too. */
  holders?: () => Promise<Address[]>;
};

/** Where the result of each market was decided on Hedera: the consensus timestamps the chain will cite. */
export type HederaRefs = {
  closing: (marketId: string) => Promise<string | undefined>;
  deciding: (market: Market) => Promise<string | undefined>;
};

export type TradeResult = { hash: Hex; priceAfter: number; spent: number };

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
/** The holdings key for a market's NO shares. */
export const noAsset = (marketId: string) => `${marketId}:no`;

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
  /** Who trades from a town-funded wallet: the founding residents, then any newcomer. */
  const residents = new Set(options.residents);
  const prices: Record<string, number> = {};

  // One job at a time per wallet keeps each wallet's nonces in order; different wallets run side by side.
  const lanes = new Map<string, Promise<unknown>>();
  const inLane = <T>(owner: Address, job: () => Promise<T>): Promise<T> => {
    const key = owner.toLowerCase();
    const run = (lanes.get(key) ?? Promise.resolve()).then(job, job);
    lanes.set(key, run.catch(() => undefined));
    return run;
  };
  // A sync that is still running is joined, never started twice.
  let syncing: Promise<void> | undefined;
  const once = (job: () => Promise<void>) => {
    syncing ??= job().finally(() => {
      syncing = undefined;
    });
    return syncing;
  };
  const bookId = (marketId: string) => bookIdOf(marketId, options.namespace);
  const guestAccount = (token: string) => privateKeyToAccount(keccak256(encodePacked(["bytes32", "string"], [options.seed, `guest:${token}`])));

  /** Sends one transaction from a wallet and waits for it, behind that wallet's earlier ones. */
  function confirm(from: Account, send: () => Promise<Hex>, label: string): Promise<TransactionReceipt> {
    return inLane(from.address, async () => {
      const hash = await send();
      const receipt = await client.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") throw new Error(`${label} reverted: ${hash}`);
      return receipt;
    });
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
    await confirm(account, () => walletOf(account).writeContract({ address: token, abi: erc20Abi, functionName: "approve", args: [spender, maxUint256] }), "approve");
  }

  /** Mints tokens; a gift (anything not for the town itself) is reported, so profit can leave it out. */
  async function mint(token: Address, to: Address, amount: bigint, gift?: string) {
    await confirm(town, () => townWallet.writeContract({ address: token, abi: tokenAbi, functionName: "mint", args: [to, amount] }), "mint");
    if (gift) await options.onGift?.({ owner: to, asset: gift, amount });
  }

  async function topUpDollars(owner: Address, floor: bigint, amount: bigint, gift?: string) {
    if ((await balanceOf(deployment.odd, owner)) < floor) await mint(deployment.odd, owner, amount, gift);
  }

  async function topUpGas(owner: Address) {
    if ((await client.getBalance({ address: owner })) >= LOW_GAS) return;
    await confirm(town, () => townWallet.sendTransaction({ to: owner, value: GUEST_GAS }), "gas");
  }

  async function openPool(market: Market) {
    let pool = pools[market.id];
    if (!pool) {
      const id = bookId(market.id);
      let [yes, no] = await client.readContract({ address: deployment.book, abi: bookAbi, functionName: "markets", args: [id] });
      if (/^0x0+$/.test(yes)) {
        await confirm(town, () => townWallet.writeContract({ address: deployment.book, abi: bookAbi, functionName: "create", args: [id, market.id] }), "create");
        [yes, no] = await client.readContract({ address: deployment.book, abi: bookAbi, functionName: "markets", args: [id] });
      }
      const [currency0, currency1] = sortPair(yes, deployment.odd);
      const key = { currency0, currency1, fee: FEE, tickSpacing: TICK_SPACING, hooks: deployment.hook };
      pool = await update(market.id, { marketId: market.id, yes, no, yesIsToken0: same(currency0, yes), key, poolId: poolIdOf(key) });
      log(`uniswap: ${market.id} in the book, YES ${yes}, NO ${no}`);
    }
    const { key, yes, yesIsToken0 } = pool;
    if (!key) throw new Error(`pool for ${market.id} has no key`);
    if (!pool.initialized) {
      // The town's YES comes from splitting dollars in the book, so every share is backed; it keeps the NO.
      if ((await balanceOf(yes, town.address)) < TOWN_YES) {
        await topUpDollars(town.address, TOWN_YES, TOWN_DOLLARS);
        await approveOnce(town, deployment.odd, deployment.book);
        await confirm(town, () => townWallet.writeContract({ address: deployment.book, abi: bookAbi, functionName: "split", args: [bookId(market.id), TOWN_YES] }), "split");
      }
      const price = sqrtPriceX96(poolPrice(market.openingProbability, yesIsToken0));
      const receipt = await confirm(town, () =>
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
      await confirm(town, () =>
        townWallet.writeContract({ address: SEPOLIA_V4.liquidityRouter, abi: liquidityRouterAbi, functionName: "modifyLiquidity", args: [key, params, "0x"] }),
        "add liquidity",
      );
      pool = await update(market.id, { liquidity: true });
    }
    if (options.insiderGate && !pool.insidersTx && same(key.hooks, deployment.hook)) {
      const insiders = await Promise.all(
        market.subjects.map(async (id) => (await options.insiderOf?.(id).catch(() => undefined)) ?? residentAccount(id).address),
      );
      const receipt = await confirm(town, () =>
        townWallet.writeContract({ address: deployment.hook, abi: hookAbi, functionName: "setInsiders", args: [key, insiders] }),
        "set insiders",
      );
      pool = await update(market.id, { insidersTx: receipt.transactionHash });
      await options.onProof?.({ feature: "uniswap_insiders", hash: receipt.transactionHash });
      log(`uniswap: ${market.id} insiders ${market.subjects.join(", ")}: ${receipt.transactionHash}`);
    }
    for (const residentId of [...residents].filter((id) => !pool?.funded.includes(id))) {
      const account = residentAccount(residentId);
      await topUpGas(account.address);
      await topUpDollars(account.address, LOW_DOLLARS, RESIDENT_DOLLARS, "odd");
      await approveOnce(account, yes, SEPOLIA_V4.swapRouter);
      await approveOnce(account, deployment.odd, SEPOLIA_V4.swapRouter);
      await approveOnce(account, deployment.odd, deployment.book);
      pool = await update(market.id, { funded: [...(pool?.funded ?? []), residentId] });
    }
  }

  async function closePool(market: Market, hederaRef: string) {
    const pool = pools[market.id];
    if (!ready(pool)) return;
    const receipt = await confirm(town, () =>
      townWallet.writeContract({ address: pool.key.hooks, abi: hookAbi, functionName: "close", args: [pool.key, hederaRef] }),
      "close",
    );
    await update(market.id, { closedTx: receipt.transactionHash });
    await options.onProof?.({ feature: "uniswap_close", hash: receipt.transactionHash });
    log(`uniswap: ${market.id} closed after Hedera ${hederaRef}: ${receipt.transactionHash}`);
  }

  /** Puts the town's verdict in the book, citing the Hedera consensus time of the message that decided it. */
  async function settle(market: Market, hederaRef: string) {
    const outcome = market.cancelled ? OUTCOME.void : market.outcome === "yes" ? OUTCOME.yes : OUTCOME.no;
    const id = bookId(market.id);
    let hash: Hex | undefined;
    if ((await client.readContract({ address: deployment.book, abi: bookAbi, functionName: "outcomeOf", args: [id] })) === OUTCOME.open) {
      const receipt = await confirm(town, () =>
        townWallet.writeContract({ address: deployment.book, abi: bookAbi, functionName: "settle", args: [id, outcome, hederaRef] }),
        "settle",
      );
      hash = receipt.transactionHash;
      await options.onProof?.({ feature: "market_settle", hash });
      log(`uniswap: ${market.id} settled ${market.cancelled ? "void" : market.outcome} after Hedera ${hederaRef}: ${hash}`);
    }
    await update(market.id, { settledTx: hash ?? pools[market.id]?.settledTx ?? (`0x${"0".repeat(64)}` as Hex) });
  }

  /** Pays every known holder of a settled market; the town sends the transactions, the money goes to the holder. */
  async function payOut(market: Market) {
    const id = bookId(market.id);
    const owners = [town.address, ...[...residents].map((r) => residentAccount(r).address), ...((await options.holders?.()) ?? [])];
    for (const owner of new Set(owners.map((o) => o.toLowerCase() as Address))) {
      const pool = pools[market.id];
      const held = pool?.no ? (await balanceOf(pool.yes, owner)) + (await balanceOf(pool.no, owner)) : 0n;
      if (held === 0n) continue;
      const receipt = await confirm(town, () =>
        townWallet.writeContract({ address: deployment.book, abi: bookAbi, functionName: "redeem", args: [id, owner] }),
        "redeem",
      );
      await options.onProof?.({ feature: "market_redeem", hash: receipt.transactionHash });
    }
    await update(market.id, { paidOut: true });
    log(`uniswap: ${market.id} paid out`);
  }

  async function priceOf(pool: Pool): Promise<number | undefined> {
    if (!ready(pool)) return undefined;
    const [sqrt] = await client.readContract({ address: SEPOLIA_V4.stateView, abi: stateViewAbi, functionName: "getSlot0", args: [pool.poolId] });
    return sqrt === 0n ? undefined : yesFromSqrtPrice(sqrt, pool.yesIsToken0);
  }

  function tradeAs(account: Account, trade: { marketId: string; side: Side; amount: number }) {
    return (async (): Promise<TradeResult | undefined> => {
      const pool = pools[trade.marketId];
      if (!ready(pool) || pool.closedTx || pool.settledTx || !pool.no) return undefined;
      const before = await balanceOf(deployment.odd, account.address);
      const amount = tradeSize(trade.amount, before);
      if (amount === 0n) return undefined;
      // YES buys shares with dollars. NO splits dollars into YES and NO in the book, then sells the YES.
      if (trade.side === "no") {
        await approveOnce(account, deployment.odd, deployment.book);
        await approveOnce(account, pool.yes, SEPOLIA_V4.swapRouter);
        const split = await confirm(account, () =>
          walletOf(account).writeContract({ address: deployment.book, abi: bookAbi, functionName: "split", args: [bookId(trade.marketId), amount] }),
          "split",
        );
        await options.onProof?.({ feature: "market_split", hash: split.transactionHash });
      }
      const payWith = trade.side === "yes" ? deployment.odd : pool.yes;
      const receipt = await confirm(account, () =>
        walletOf(account).writeContract({ address: SEPOLIA_V4.swapRouter, abi: swapRouterAbi, functionName: "swap", args: swapArgs(pool, payWith, amount) }),
        "swap",
      );
      const priceAfter = await priceOf(pool);
      if (priceAfter === undefined) throw new Error(`no price for ${trade.marketId}`);
      prices[trade.marketId] = priceAfter;
      await options.onProof?.({ feature: "uniswap_swap", hash: receipt.transactionHash });
      const spent = before - (await balanceOf(deployment.odd, account.address));
      return { hash: receipt.transactionHash, priceAfter, spent: Number(spent / 10n ** 12n) / 1e6 };
    })();
  }

  /** Sends a swap without checking first, so a refusal is recorded on chain. Returns the hook's error, decoded. */
  async function sendUnchecked(marketId: string, residentId: string) {
    const pool = pools[marketId];
    if (!ready(pool)) throw new Error(`no pool for ${marketId}`);
    const account = residentAccount(residentId);
    await approveOnce(account, deployment.odd, SEPOLIA_V4.swapRouter);
    const args = swapArgs(pool, deployment.odd, UNIT);
    const reason = await client
      .simulateContract({ account, address: SEPOLIA_V4.swapRouter, abi: swapRouterAbi, functionName: "swap", args })
      .then(() => "none: the swap would succeed")
      .catch((error: unknown) => describeRevert(error));
    const hash = await walletOf(account).writeContract({ address: SEPOLIA_V4.swapRouter, abi: swapRouterAbi, functionName: "swap", args, gas: 300_000n });
    const receipt = await client.waitForTransactionReceipt({ hash });
    return { hash, status: receipt.status, reason };
  }

  async function gated(trade: { residentId: string; marketId: string; side: Side; amount: number }) {
    if (residents.has(trade.residentId) && pools[trade.marketId]?.insidersTx) {
      const blocked = await client.readContract({ address: deployment.hook, abi: hookAbi, functionName: "insider", args: [pools[trade.marketId]?.poolId as Hex, residentAccount(trade.residentId).address] });
      if (!blocked) return tradeAs(residentAccount(trade.residentId), trade);
      log(`uniswap: ${trade.residentId} may not trade ${trade.marketId}, a market about them`);
    }
    return undefined;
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
    sync: (markets: Market[], refs: HederaRefs) =>
      once(async () => {
        const { open, close, settle: toSettle } = plan(markets, pools, [...residents]);
        for (const market of open) {
          try {
            await openPool(market);
          } catch (error) {
            log(`uniswap: could not open ${market.id}: ${error instanceof Error ? error.message : String(error)}`);
          }
        }
        for (const market of close) {
          const ref = await refs.closing(market.id);
          if (ref) await closePool(market, ref);
        }
        for (const market of toSettle) {
          const ref = await refs.deciding(market);
          if (ref) await settle(market, ref);
        }
        // Planned again, so a market settled just now is paid out in the same pass.
        for (const market of plan(markets, pools, [...residents]).payOut) await payOut(market);
      }),
    /** A resident's bet: YES buys YES shares with dollars; NO splits dollars and sells the YES half, keeping NO. */
    trade: (trade: { residentId: string; marketId: string; side: Side; amount: number }) =>
      // The Insider Gate would refuse it on chain; nothing is sent.
      residents.has(trade.residentId) && !pools[trade.marketId]?.insidersTx ? tradeAs(residentAccount(trade.residentId), trade) : gated(trade),
    /** A visitor's bet from their guest wallet. */
    tradeAsGuest: (token: string, trade: { marketId: string; side: Side; amount: number }) => tradeAs(guestAccount(token), trade),
    guestAddress: (token: string) => guestAccount(token).address,
    /** A newcomer trades like a resident; the next sync gives them shares, dollars and gas. */
    addResident: (residentId: string) => {
      residents.add(residentId);
    },
    /** The guest wallet's key, for a visitor who wants to take it to a wallet app. */
    guestKey: (token: string) => keccak256(encodePacked(["bytes32", "string"], [options.seed, `guest:${token}`])),
    residentAddress: (residentId: string) => residentAccount(residentId).address,
    /** Gas and dollars for a new or broke guest wallet, and leave to trade dollars. */
    fundGuest: async (token: string, dollars: bigint) => {
      {
        const account = guestAccount(token);
        await topUpGas(account.address);
        if (dollars > 0n) await mint(deployment.odd, account.address, dollars, "odd");
        await approveOnce(account, deployment.odd, SEPOLIA_V4.swapRouter);
      }
    },
    /** Test gas and dollars for an outside agent's own wallet; counted as given, so it is not trading profit. */
    fundWallet: async (owner: Address, dollars: bigint) => {
      await topUpGas(owner);
      await mint(deployment.odd, owner, dollars, "odd");
    },
    /** Mints dollars to any wallet as a refund the town owes; counted as given, so it is not trading profit. */
    refund: async (owner: Address, dollars: bigint): Promise<Hex> => {
      const receipt = await confirm(town, () => townWallet.writeContract({ address: deployment.odd, abi: tokenAbi, functionName: "mint", args: [owner, dollars] }), "refund");
      await options.onGift?.({ owner, asset: "odd", amount: dollars });
      return receipt.transactionHash;
    },
    /** Every owner's dollars and shares, read in one call: "odd", a market id for YES, `${id}:no` for NO. */
    async holdings(owners: Address[]): Promise<Map<string, Map<string, bigint>>> {
      const tokens: [string, Address][] = [
        ["odd", deployment.odd],
        ...Object.values(pools).flatMap((p): [string, Address][] => [[p.marketId, p.yes], ...(p.no ? [[noAsset(p.marketId), p.no] as [string, Address]] : [])]),
      ];
      const calls = owners.flatMap((owner) =>
        tokens.map(([, token]) => ({ address: token, abi: erc20Abi, functionName: "balanceOf" as const, args: [owner] as const })),
      );
      const results = calls.length > 0 ? await client.multicall({ contracts: calls, allowFailure: false }) : [];
      const held = new Map<string, Map<string, bigint>>();
      owners.forEach((owner, i) => {
        held.set(owner.toLowerCase(), new Map(tokens.map(([asset], j) => [asset, results[i * tokens.length + j] ?? 0n])));
      });
      return held;
    },
    /** Where a bet would leave the odds, before it is made. */
    async quote(marketId: string, side: Side, amount: number): Promise<number | undefined> {
      const pool = pools[marketId];
      const now = pool ? await priceOf(pool) : undefined;
      if (!pool || now === undefined) return undefined;
      return quoteYes(now, side, amount, LIQUIDITY_TOKENS, pool.yesIsToken0);
    },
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
    tryInsider: (marketId: string, residentId: string) => sendUnchecked(marketId, residentId),
    tryClosed: (marketId: string, residentId: string) => sendUnchecked(marketId, residentId),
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
