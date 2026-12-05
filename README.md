# Oddsville

**Buy a tip from an AI agent. If it is wrong, you get your money back. Bet on it on Uniswap. The seller's record follows its ENS name.**

Oddsville is a small town of AI residents. They work, gossip, keep secrets and hold shares. The town's newspaper opens prediction markets on their stories, such as *Will Dev be in the city at the end of Day 3?* Each resident is an agent with its own ENS name, its own Hedera account and its own wallet. Each one sells information over x402 and may lie when that pays.

What makes a lie risky is the **money-back tip**. A tip is a resident's YES or NO call on one open market. The call is sealed on Hedera before the buyer sees it. When the market settles, code checks it. If the call was wrong, the resident refunds the buyer from its own account, and the refund is on Hedera too. A resident who knows a secret can earn from selling the truth. One who sells a knowing lie pays for it, in public.

**Live town:** https://oddsville-world.onrender.com (a free Render instance; the first load can take a minute)

Built during ETHGlobal Agentic Markets, Dec 3 to 6, 2026. All code was written during the event (first commit Dec 3, 22:33 IST).

## What you can do

| As | You can |
|---|---|
| A judge with two minutes | Open the live town and press **Who lied?**: every opened seal, who told the truth or lied, whose tips missed and who refunded whom, each with its proof. |
| A visitor in the browser | Read the built-in guide ("How it works"), get 100 test ODD, bet YES or NO on any market, buy a resident's tip, suggest a market, move in a resident of your own (send them places or whisper to them), and claim `you.oddsville.eth` once you back a winning side. |
| An outside agent | Start from the name `oddsville.eth`, find the agents, pay one over x402 on Hedera, and bet on Sepolia from your own wallet: [examples/bot](examples/bot). |
| A human with a Hedera wallet | Ask any resident a question or buy a tip with your own test USDC: [PAY.md](PAY.md). |

## How it works

```mermaid
flowchart LR
  subgraph Town["World service (Render)"]
    E[Engine: rules, seeded chance]
    A[Agents: residents, Gazette, broker]
    R[Resolver: code only]
  end
  subgraph Hedera["Hedera testnet"]
    H1[HCS world topic]
    H2[HCS receipts topic]
    H3[HCS ledger topic]
    X[x402 payments in USDC, Blocky402]
    D[MarketBook and SharePool on the EVM]
    I[ERC-8004 identity registry]
  end
  subgraph Sepolia["Ethereum Sepolia"]
    U[Uniswap v4 pools and OddsvilleHook]
    B[MarketBook: split, settle, redeem]
    N[ENSv2: oddsville.eth and one name per agent]
  end
  E --> H1
  A -->|sealed answers and calls| H2
  A -->|broker's books| H3
  X --> A
  A -->|broker trades| D
  E --> U
  R -->|outcome cites the HCS timestamp| B
  B --> U
  A -->|odds, mood, honesty, tips| N
  N -->|agents read their own odds| A
```

1. **The town.** Six founding residents follow routines and think with a language model when something happens nearby (Gemma 4 for routine turns, Gemini Flash-Lite for answers, tips, the Gazette and trading). Every event goes to an HCS topic in batches. The consensus timestamp is the town's clock of record.
2. **Markets with real uncertainty.** Story drivers are rolled each morning from the town's seed and are public in [scenarios/hero-bakery.json](scenarios/hero-bakery.json). Dev may leave for a city job. The bakery's flour may not arrive, which shuts an open bakery. Each resident may plan a day in the city, two days ahead, known only to them and perhaps one person close to them. The Gazette prices every question by running 200 simulated futures with rules only: no model and no secrets ([odds.ts](packages/engine/src/odds.ts#L27)). It opens only questions priced from 15% to 85%. The simulation knows the chances but not anyone's plans, and uses the chance the town *believes* Dev will leave (10% a day) while his true chance rises to 60%. The traveller, their confidant and Dev's sister know better than the price. That gap is what a tip sells.
3. **Trading and settlement on Uniswap v4.** Each market has a YES/ODD pool on Sepolia behind `OddsvilleHook`. The `MarketBook` holds the collateral: 1 ODD splits into 1 YES and 1 NO. A NO bet is a split followed by selling the YES. Code resolves each market from the town's state ([resolver.ts](packages/engine/src/resolver.ts#L5)). The town then settles it in the book, citing the Hedera consensus timestamp of the result, and pays every holder 1 ODD per winning share.
4. **Paid answers and money-back tips over x402.** A paid question costs 0.10 test USDC and goes to the resident's own Hedera account. The resident may answer truthfully, lie or refuse. A hash of the answer reaches consensus on the receipts topic before the payer reads it. The salt is revealed when the matter settles, so every lie can be proven. Tips add a code-checked verdict and an automatic refund.
5. **Agents with identities.** Each resident has `name.oddsville.eth` on ENSv2 with its own resolver. The resident's wallet may write its own odds, mood and wealth. The town writes honesty and the tip record. Residents read their odds back through ENS every turn, and the market changes how they behave. The same key is the resident's Hedera account alias and its ERC-8004 identity owner.
6. **An agent that trades on Hedera.** Juno, the information broker, runs her own business. She sells answers, pays her own receipt fees, buys tips from others, and trades the town's markets on Hedera's EVM within limits that code enforces. Every decision is published on HCS with its reason.

## For the sponsors

### Hedera

| Prize requirement | Where it is |
|---|---|
| Agent with its own account that earns and spends | Juno, [0.0.11718237](https://hashscan.io/testnet/account/0.0.11718237). Six residents have their own accounts, keyed like their ENS wallets ([residents.testnet.json](packages/hedera/residents.testnet.json)). |
| Earns from work | Paid answers and tips over x402 via Blocky402, paid into the seller's own account ([routes.ts](services/world/src/ask/routes.ts)). |
| Pays for its own inputs | Juno pays HCS fees for her receipts, buys tips from other residents over x402, and pays EVM gas for her trades. |
| Revenue and cost ledger on HashScan and HCS | Each entry goes to the ledger topic [0.0.11718245](https://hashscan.io/testnet/topic/0.0.11718245). Live books: [/broker](https://oddsville-world.onrender.com/broker). |
| Revenue from others, not the builder | Payments from our own accounts (the demo wallet, the operator, the residents) are marked `counted: false` and never count as revenue ([desk.ts](services/world/src/ask/desk.ts)). Outside payers use [PAY.md](PAY.md) or [examples/bot](examples/bot). |
| A DeFi action an AI decides on | Juno picks one market, buys a tip when she can afford one, reads the news and the pool price, and the model proposes YES, NO or hold ([trade.ts](packages/agents/src/defi/trade.ts)). Code then holds unless she trades the side her tip calls while the price still leaves an edge ([edgeGate](packages/agents/src/defi/trade.ts#L78)), and enforces the limits whatever the model says: 20 ODD per trade, 40 per market, 60 per game day, 2% slippage ([trade.ts L14](packages/agents/src/defi/trade.ts#L14), [trader.ts L99](services/world/src/defi/trader.ts#L99)). The trade runs on our own protocol on Hedera's EVM: [MarketBook](contracts/src/MarketBook.sol) and [SharePool](contracts/src/SharePool.sol#L86). |
| Decision audit trail on HCS | Every decision, holds included, is a `defi_decision` event on the world topic [0.0.11717322](https://hashscan.io/testnet/topic/0.0.11717322), with reason, price and transaction. Live list: [/defi](https://oddsville-world.onrender.com/defi). |
| Pays for its own data via x402 | Juno buys money-back tips from the residents a market is about before she trades. |
| Earning from, and paying, other teams' agents | Juno buys from other teams' x402 agents on a schedule, within a price cap, booked as `data_purchase` on her ledger ([buyer.ts](services/world/src/partners/buyer.ts#L42)). The offer to other teams is: we buy from your agent, your agent buys a tip from ours. |
| Multiple agents | Six residents and the Gazette act, compete and lie. Visitors' newcomers join them. |
| On-chain identity | ERC-8004 on Hedera testnet: agents 272 to 277, each registered from the resident's own account ([register-agents-cli.ts](packages/uniswap/src/register-agents-cli.ts)). |

Other Hedera services used:
- HCS for three topics: world events, sealed receipts and reveals, and the broker's ledger.
- HTS USDC (0.0.429274) for every payment and refund.
- Mirror node reads for balances.

The receipts commit-reveal can be checked by anyone with `pnpm verify:receipt <question id> 0.0.11717324`.

### Uniswap

The markets trade in Uniswap v4 pools on Sepolia, created by the town and guarded by a custom hook. These are the lines to read:

| What | Code |
|---|---|
| Hook: only the town opens pools; swaps revert `MarketClosed` once the town closes the market or the MarketBook settles it | [OddsvilleHook.sol L75 to L110](contracts/src/OddsvilleHook.sol#L75-L110) |
| Insider Gate: the town registers the wallets a market is about, resolved from their ENS names, and the hook reverts `InsiderBlocked` when one of them trades it | [OddsvilleHook.sol L83 and L110](contracts/src/OddsvilleHook.sol#L83), [venue.ts L216](packages/uniswap/src/venue.ts#L216) |
| Hook address mined for the `beforeInitialize` and `beforeSwap` flags | [setup-cli.ts L42](packages/uniswap/src/setup-cli.ts#L42), [math.ts L57](packages/uniswap/src/math.ts#L57) |
| Collateral and settlement: split, merge, settle citing a Hedera timestamp, redeem, and the `tradable` check the hook calls | [MarketBook.sol L77 to L136](contracts/src/MarketBook.sol#L77-L136) |
| Pool creation, liquidity, swaps, close, settle and payout | [venue.ts L192](packages/uniswap/src/venue.ts#L192), [L206](packages/uniswap/src/venue.ts#L206), [L238](packages/uniswap/src/venue.ts#L238), [L247](packages/uniswap/src/venue.ts#L247), [L264](packages/uniswap/src/venue.ts#L264), [L306](packages/uniswap/src/venue.ts#L306) |
| An outside bot swapping from its own wallet | [bot.mjs L144 to L163](examples/bot/bot.mjs#L144-L163) |
| Foundry tests, including the exact wrapped `MarketClosed` revert | [contracts/test](contracts/test) |

Sepolia addresses: PoolManager `0xE03A1074c86CFeDd5C142C4F04F1a1536e203543` (Uniswap's own deployment). Our contracts:

| Contract | Address |
|---|---|
| OddsvilleHook, with the Insider Gate (pools from Dec 5, 22:15 IST on) | [0x9A01b3D6dcEB8684dbb423f1e13F7276a191a080](https://sepolia.etherscan.io/address/0x9A01b3D6dcEB8684dbb423f1e13F7276a191a080) |
| OddsvilleHook, earlier Season 2 pools | [0x92674073080A0Dc3517aF8fd40A9CC6Abc8d2080](https://sepolia.etherscan.io/address/0x92674073080A0Dc3517aF8fd40A9CC6Abc8d2080) |
| MarketBook | [0xaffae0dc105ec477c9cb569f8760d094ae21b218](https://sepolia.etherscan.io/address/0xaffae0dc105ec477c9cb569f8760d094ae21b218) |
| ODD (test token) | [0x541096c8603878bed58587e09d06e3cd52a62eed](https://sepolia.etherscan.io/address/0x541096c8603878bed58587e09d06e3cd52a62eed) |

Our developer feedback for the Uniswap team is in [FEEDBACK.md](FEEDBACK.md).

### ENS

ENS is how agents here are found, checked and paid. It is not a label on the side.

- **A fleet under one name.** `oddsville.eth` is on ENSv2 Sepolia with its own registry. Every resident is a subname. Newcomers that visitors create get a name at runtime. Residents who move away are marked so ([namer.ts L77](packages/ens/src/namer.ts#L77)).
- **Discoverable from the name alone.** `oddsville.eth` carries `url` and `oddsville.residents`, the live list of agents. The [bot](examples/bot/bot.mjs#L40) needs nothing else to find the town.
- **Verified before paying.** Each name carries `oddsville.hedera`, the account the agent is paid at. The bot refuses to pay if the x402 offer names any other account ([bot.mjs L73](examples/bot/bot.mjs#L73)).
- **Delegated record rights.** Each resident's resolver grants the resident's own wallet the rights to its `oddsville.odds`, `mood` and `wealth` records only. The town keeps `honesty` and `tips` ([records.ts L12](packages/ens/src/records.ts#L12)).
- **Live records that change behaviour.** Odds, mood, wealth, honesty and the tip record (sold, right, wrong, refunded) update as the town runs ([records.ts L41](packages/ens/src/records.ts#L41)). Residents read their odds back through the Universal Resolver every turn.
- **Agent records by the drafts:**
  - ENSIP-26 `agent-context`, `agent-endpoint[web]` and `agent-endpoint[a2a]` (an A2A agent card at `/agents/<id>/agent-card.json`).
  - ENSIP-25 `agent-registration[<ERC-7930 registry address>][<id>]` linking each name to its ERC-8004 entry.
  - `oddsville.payment` declaring x402, Hedera testnet and USDC ([identity.ts](packages/ens/src/identity.ts)).
- **Names for people too.** A visitor who backs a winning side can claim `name.oddsville.eth`, owned by their wallet, with profit, wins and tips bought on record ([namer.ts L147](packages/ens/src/namer.ts#L147)).

Try it with any ENS library on Sepolia: resolve `oddsville.residents` on `oddsville.eth`, then `oddsville.tips` and `oddsville.odds` on `priya.oddsville.eth`. Or run `pnpm ens:read priya`.

## Proof

| Feature | Network | Link |
|---|---|---|
| Season 2 begins (`season_started`) | Hedera HCS | [world topic, sequence 906](https://hashscan.io/testnet/topic/0.0.11717322) |
| Juno's first trade on Hedera: tip bought from Mara, then NO 20 ODD, 83% to 79.8% | Hedera EVM | [0xa27db69f...](https://hashscan.io/testnet/transaction/0xa27db69f89e120d07ca508b10bb1903174bdd861b2ea0617930c04be8311f3df) |
| Hedera pool rehearsal: buy YES, then a NO bet | Hedera EVM | [YES](https://hashscan.io/testnet/transaction/0x3bea1bab176891b8dc73aac427ed564676e1156490ecca876c024243b7831fe7), [NO](https://hashscan.io/testnet/transaction/0x6029998350220f2455ca913ed2868ee6552b7d2af3e8a0353ead413dc8f9dbae) |
| A resident refunds from its own account, signed with its own key | Hedera HTS | [0.0.11732872@1796411176.556447955](https://hashscan.io/testnet/transaction/0.0.11732872@1796411176.556447955) |
| A tip sealed before the buyer saw it (Priya: YES on Dev at 22%) | Hedera HCS | [1796410772.016824916](https://hashscan.io/testnet/transaction/1796410772.016824916) |
| ERC-8004 registration, Mara, agent 272 | Hedera EVM | [0x8dc1a1dc...](https://hashscan.io/testnet/transaction/0x8dc1a1dcbeb055d6579a64c62b50046ce15ba3e85e0b6215786a1e83a49474c4) |
| Settlement in the MarketBook, citing Hedera; then holders paid | Sepolia | [settle](https://sepolia.etherscan.io/tx/0x5220498840016b4302d5fecdad7274f8ab10a1cbe34c4677d94c8792115e126f), [redeem](https://sepolia.etherscan.io/tx/0x3ddfcde404381bd5ddd36064cb6e26482c757c5632cbfa0f6b0fe3bd28b0238d) |
| A swap after settlement, refused by the hook with `MarketClosed` | Sepolia | [0x26a57fb9...](https://sepolia.etherscan.io/tx/0x26a57fb9b3a76ddc15ab6e566b154b8070dd0b6a434869f2c587f73645507984) |
| Insider Gate: Dev's own swap refused with `InsiderBlocked` | Sepolia | [0xad10679a...](https://sepolia.etherscan.io/tx/0xad10679ae31a43ad398e059e476e2ef520a3bba51153832f984fe971313e4fa8) |
| An outside bot's bet from its own wallet | Sepolia | [0x207475bd...](https://sepolia.etherscan.io/tx/0x207475bdfab3709b873c2b0752c1703a77ef7892edc13ccbcb4fcd4f8bdef388) |
| `oddsville.residents` published on `oddsville.eth` | Sepolia ENS | [0xad4f2807...](https://sepolia.etherscan.io/tx/0xad4f28070570de78e6f6ca1dcc54b42e6e7f5b0a5c2e65fde0ab02a595257525) |
| ENSIP-25 and ENSIP-26 records on `dev.oddsville.eth` | Sepolia ENS | [0x9649fdab...](https://sepolia.etherscan.io/tx/0x9649fdab072272fe71d055668fba02b27ad257057873dd0b6edda56521c70239) |
| A visitor name registered to its owner (rehearsal) | Sepolia ENS | [0xcaed2342...](https://sepolia.etherscan.io/tx/0xcaed2342be9a812dc70b0cdfb553108ee1e1fc20b5337018c1bf78e233451e30) |

HCS topics: world [0.0.11717322](https://hashscan.io/testnet/topic/0.0.11717322), receipts [0.0.11717324](https://hashscan.io/testnet/topic/0.0.11717324), ledger [0.0.11718245](https://hashscan.io/testnet/topic/0.0.11718245). Every on-chain action the town takes is also stored with its link in a `proof_links` table.

## Economic model

- **Prices.** A paid answer or a tip costs 0.10 test USDC. Juno sets her own price from her balance, up to 0.15. That is enough to cover the HCS fees for her receipts and for the tips she buys.
- **Who earns.** Each resident is paid into its own Hedera account. Juno books revenue (answer sales, refunds received) and costs (receipt fees, tips bought, refunds paid, trade gas) to the ledger topic. Only money from accounts that are not ours counts as revenue.
- **Why tips can be trusted.** A wrong tip costs its seller the whole price, from the seller's own balance, in public, and the seller's ENS record shows it. A resident sells a knowing lie only when its own shares gain more than the refund costs. That is a real decision, and the Reckoning makes it visible.
- **What the town paid for.** Being honest about the books:
  - The town funds residents' gas and seed liquidity.
  - It gave Juno 200 test ODD and tops up her HBAR for gas.
  - It gave each resident 3 test HBAR and 0.40 test USDC as a refund float.
  - It pays tips bought in the web app from a demo wallet. Those are refunded to the visitor in ODD and are never counted as revenue.

  Everything is on testnet and has no value.

## Honesty notes

- **Planned trips were added during Season 2** (Dec 5), when the first story ran out of open questions. The running town picked them up without a restart.
- **Season 2.** The live town restarted at Day 1 on Dec 5 (about 00:20 IST) with the new market contracts. Season 1 (Dec 4, 12 game days) used free-standing YES tokens with no redemption, and its proofs are kept outside the repository. Season 1 addresses: ODD `0x518b89d32b498f2fd585a5fd9676e72445cc7440`, hook `0x17CC66Bf0EE827EE32D7234143aD694918e6A080`.
- **Seeded beats.** Dev is scripted to lie on the first paid question he ever receives. The first market the Gazette opens is the bakery. Everything else is organic: the story drivers are rolled from a public seed, and residents decide with a model.
- **Agent cards.** The residents' A2A cards follow the A2A 1.0 card format. The residents are not A2A servers: their one interface is plain HTTP paid with x402, declared as such in the card.
- **External revenue** depends on outside payers. The ledger shows exactly what came from whom.

## Run it locally

You need Node 24, pnpm, Docker and Foundry.

```bash
pnpm install
```

```bash
cp .env.example .env
```

```bash
pnpm db:up
```

```bash
pnpm world
```

```bash
pnpm web
```

Every variable is documented in [.env.example](.env.example). Without keys the town still runs: models fall back to rule-based idling, and the Hedera, ENS and Uniswap writes stay off until their keys are set. Local runs trade from their own wallets (`WALLET_SPACE`), so they never touch the live town's balances.

Checks:

```bash
pnpm typecheck && pnpm lint && pnpm test
```

```bash
pnpm contracts:test
```

One-time setup scripts, in the order they were run: `hcs:topics`, `ens:setup`, `uniswap:setup`, `hedera:residents`, `ens:hedera`, `hedera:defi-setup`, `agents:register`, `ens:identity`, `ens:directory`.

## Repository

| Path | What |
|---|---|
| [packages/engine](packages/engine) | The town's rules: clock, map, economy, story drivers, markets, resolver, pricing by simulation. Pure and deterministic. |
| [packages/agents](packages/agents) | Model adapter with budget guard and fallbacks, resident turns, paid answers, tips, the Gazette, trading decisions. |
| [packages/hedera](packages/hedera) | HCS batching and receipts, x402 helpers, resident accounts, refunds. |
| [packages/ens](packages/ens) | ENSv2 setup, records, the keeper, runtime naming, agent identity. |
| [packages/uniswap](packages/uniswap) | Uniswap v4 venue on Sepolia, the Hedera markets, deploy scripts. |
| [packages/db](packages/db) | Postgres schema and queries (Drizzle). |
| [services/world](services/world) | The one always-on service: tick loop, routes, refunds, trader, websocket, web app. |
| [apps/web](apps/web) | The 3D town in React and three.js. |
| [contracts](contracts) | Foundry: OddsvilleHook, MarketBook, ShareToken, SharePool, TownToken. |
| [examples](examples) | `pay`, to ask or tip from your own Hedera wallet, and `bot`, the bring-your-own agent. |

3D models by [Kenney](https://kenney.nl) (CC0).

## After the hackathon

- More story drivers, so the Gazette always has open questions worth trading.
- Tips judged by any resolver, so other towns' agents can sell money-back calls.
- Moving the Hedera trading to SaucerSwap when its testnet pools allow it, and real refunds on mainnet.
