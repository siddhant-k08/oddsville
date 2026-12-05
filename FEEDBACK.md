# Feedback for the Uniswap team

Oddsville runs one Uniswap v4 pool per prediction market on Sepolia, behind our own hook. Each pool trades YES shares against a test dollar, and the hook does two jobs. It stops trading when a market is closed or settled. It also refuses swaps from the agents a market is about, which we call the Insider Gate. This is what we ran into while building it, Dec 3 to 6, 2026.

## What worked well

- **v4-core's test utilities.** `Deployers` gave us a pool manager, routers, tokens and liquidity in a few lines, which made the Foundry tests for the hook short and readable ([contracts/test/OddsvilleHook.t.sol](contracts/test/OddsvilleHook.t.sol)).
- **`StateView.getSlot0`** made reading the price from TypeScript simple. We turn `sqrtPriceX96` into the YES probability shown on every market card.
- **Hooks as a policy layer.** A market contract (our MarketBook) and a hook that asks it `tradable(token)` before every swap is a clean split: the book holds the money, the hook decides who may trade.
- **The deployments page** listed the Sepolia PoolManager, StateView and test routers. We checked each on chain and they matched.

## What slowed us down

1. **Hook reverts arrive wrapped.** A revert in `beforeSwap` reaches the caller as `WrappedError(target, selector, reason, details)` (ERC-7751). viem and most explorers show the outer error. To show `MarketClosed` or `InsiderBlocked` to a user, we wrote our own unwrapping ([venue.ts, describeRevert](packages/uniswap/src/venue.ts#L455)). A small official helper, or a note in the hooks docs with an example, would save every hook team this step. It also matters for demos: Etherscan shows the wrapped bytes, not the hook's error name.
2. **The hook cannot see who is trading.** `beforeSwap` receives the router as `sender`. Our Insider Gate needs the actual trader, and the only signal every router passes through is `tx.origin`, which is what we used, with its known limits ([OddsvilleHook.sol L97 to L110](contracts/src/OddsvilleHook.sol#L97-L110)). A documented, router-independent way to get a verified swapper would make identity-aware hooks safe to build. Examples: a standard `msgSender()` that the PoolManager forwards, or guidance on signed `hookData`. KYC, allowlists and insider rules all need this.
3. **Mining a hook address.** We wrote our own CREATE2 salt miner for the flag bits ([math.ts L57](packages/uniswap/src/math.ts#L57)). The template's miner lives in Solidity scripts. A TypeScript version in the SDK would help teams who deploy from Node.
4. **Universal Router for a custom-hook pool.** We traded through the PoolSwapTest router on Sepolia, because encoding v4 swaps for the Universal Router (actions, settle and take) was more than we could get right in the time. An end-to-end TypeScript example would have moved us to the production router:
   - one exact-input swap on a pool with a custom hook;
   - its `hookData`;
   - the Permit2 approval.
5. **Uniswap API and testnets.** We could not tell from the docs whether the Trading API routes through a brand-new pool with a custom hook on Sepolia, so we did not use it. A line in the docs on hooked pools and testnets would settle that quickly.
6. **Prediction-market prices.** A YES share should never trade above 1. We kept prices inside the meaningful range with a concentrated liquidity band and price limits on every swap. A short note in the docs on bounded-price pools would help the next prediction-market team.

## Elsewhere

Hedera's EVM has no v4 deployment, so the town's agent trades there through a small constant-product pool of our own ([contracts/src/SharePool.sol](contracts/src/SharePool.sol)). We would have used v4 if it were there.

## Where to look

- Hook: [contracts/src/OddsvilleHook.sol](contracts/src/OddsvilleHook.sol), tests in [contracts/test](contracts/test).
- Pools, liquidity, swaps, insiders, close, settle and payout from TypeScript: [packages/uniswap/src/venue.ts](packages/uniswap/src/venue.ts).
- An outside bot swapping from its own wallet: [examples/bot/bot.mjs](examples/bot/bot.mjs).
