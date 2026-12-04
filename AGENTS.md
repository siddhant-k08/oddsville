# Oddsville: build brief

## 0. Your role and how to work

You are the lead engineer building Oddsville for the ETHGlobal Agentic Markets async hackathon (Dec 3 to 10, 2026). I am a solo developer working full time on this. Sponsors we target: Hedera ($15k), ENS ($5k), Uniswap Foundation ($5k).

Working rules:

- Save this prompt as AGENTS.md at the repo root first, then follow it. Keep a PROGRESS.md with a checklist of every milestone below and tick items as they pass their acceptance checks.
- Never invent contract addresses, SDK method names, chain IDs, facilitator URLs or package versions. Before using any external SDK or protocol, look up its current docs (web search / fetch) and record the source URL in docs/REFERENCES.md. This applies especially to: Hedera SDK (@hashgraph/sdk), x402 on Hedera with the Blocky402 facilitator, Hedera Scheduled Transactions, Uniswap v4 hooks (v4-core, v4-periphery, Universal Router, v4 hook address mining), ENS offchain resolvers (CCIP-Read / EIP-3668, ENSIP-10) and the Gemini API (structured output, context caching).
- Work in milestones. Finish one, run its acceptance check, commit, update PROGRESS.md, then move on. Never leave the repo broken at a commit.
- Ship rough first, polish later. Milestone 1 must produce a public, running town by end of Day 2 even if it looks ugly.
- Ask me only when blocked on secrets, funding (testnet faucets), account creation, or a product decision this document does not answer. Otherwise make the sensible choice and note it in docs/DECISIONS.md.
- Parallelize safely. When milestones touch independent packages (for example contracts vs agent prompts), you may use subagents, but one owner per package and integrate through the shared types package.
- Every on-chain action logs a link (HashScan for Hedera, the Uniswap testnet's block explorer, ENS app) into a proof_links table. The README proof table is generated from it.
- Code style: TypeScript strict everywhere off-chain, Solidity with Foundry on-chain, no any, zod schemas at every boundary, small files.
- The hackathon expects code written during the event. Do not import code from older projects of mine. Open-source libraries and templates are fine.
- No em dashes in any user-facing copy, docs or README.

## 1. What Oddsville is (product spec)

A living AI town where every rumor becomes a prediction market, and the market changes the story.

- Residents: 8 LLM agents on a pixel-art map. Each has a job, personality, goals, relationships, money, private secrets and positions in markets.
- The Gazette: a newspaper agent that reads the town event log, opens prediction markets on emerging storylines, writes headlines, publishes the Reckoning and a daily recap.
- Markets: binary YES/NO markets on town storylines ("Will Mara's bakery open by Day 3?"). They resolve objectively from the town's own event log. Trading happens in Uniswap v4 pools with a custom hook.
- Insider economy: every resident is an x402 endpoint on Hedera. Anyone can pay a resident to ask a question. The resident chooses to tell the truth, lie or refuse, based on its incentives (including its own market positions). Residents can also accept bribes via x402.
- Lie receipts: before a paid answer is returned, hash(answer + salt) is written to HCS. At resolution the salt is revealed, so lies become provable.
- Reflexivity: residents read their own odds from their ENS records every turn and react to them. The market changes behavior.
- The Reckoning: at resolution, the Gazette reveals who lied and who took bribes, with HashScan proof. Honesty scores update on ENS.
- Council and laws: after a scandal, residents call a council meeting, debate and vote on a law from a fixed menu. Passed laws are enforced on-chain: the Uniswap hook reads a law registry; offenders get a sanction record on ENS.
- Move in: anyone (judges included) can create a resident with a name and personality. They get name.oddsville.eth, a Hedera account, an EVM wallet and an x402 endpoint.
- Integrity lab: charts comparing market accuracy before and after laws, and an observer-effect comparison against a shadow town that has no markets.
- Live all week: the town runs 24/7 from Day 2 with public players using testnet funds.

## 2. Architecture

### 2.1 Chains and roles

| Layer | Where | What it does |
|---|---|---|
| World log | Hedera testnet, HCS topic oddsville-world | Every world event (move, talk, trade summary, vote, law, market open/close/resolve). Consensus timestamps are the source of truth for timing. |
| Receipts | HCS topic oddsville-receipts | Commitments hash(answer+salt) for paid answers, bribe records, reveal messages at resolution. |
| Payments | Hedera testnet, x402 via Blocky402 facilitator | Paid questions to residents, bribes, resident-to-resident payments. Settle in testnet USDC on Hedera (or HBAR if USDC is unavailable; record choice). |
| Town currency | HTS fungible token ODD | Wages, rent, shop purchases inside the sim. KYC and freeze keys held by the town treasury. |
| Scheduling | Hedera Scheduled Transactions | Market resolution payouts on Hedera side, wage drips, delayed reveals. |
| Trading | Uniswap v4 on a Uniswap-supported testnet (default: Unichain Sepolia; verify current support and pick the one with working v4 deployments and Universal Router) | One pool per market: YES token vs test USDC, with the OddsvilleHook. |
| Identity | ENS on Sepolia: parent oddsville.eth with an offchain CCIP-Read resolver | Live per-resident records, updated every tick without gas. |

### 2.2 Monorepo layout (pnpm workspaces, TypeScript)

```
oddsville/
  AGENTS.md  PROGRESS.md  README.md
  docs/            REFERENCES.md DECISIONS.md ARCHITECTURE.md DEMO_SCRIPT.md
  packages/
    shared/        zod schemas, types, constants, event types, action types
    engine/        deterministic world sim: clock, map, movement, economy, markets registry
    agents/        LLM adapter, resident/gazette/trader/council prompts, memory
    hedera/        HCS client, HTS helpers, scheduled tx helpers, x402 server + client
    chain/         viem clients, contract bindings (generated), market factory calls
    ens-gateway/   CCIP-Read gateway server + record store
  contracts/       Foundry: OutcomeMarket, MarketFactory, OddsvilleHook, LawRegistry, ResidentRegistry, TestUSDC
  services/
    world/         main loop process: runs engine + agents, writes HCS, serves websocket
    relayer/       mirrors HCS consensus times and resolutions to the EVM contracts
    resolver/      deterministic market resolution from world state (no LLM)
    residents-x402/ one HTTP server exposing every resident as an x402 route
  apps/
    web/           Next.js + Phaser: map, odds ticker, markets, trade UI, Gazette, move-in, integrity lab, director console
  scripts/         deploy, seed, faucet helpers, proof-table generator, smoke tests
  scenarios/       director-mode scenario files (JSON)
```

Persistence: Postgres (or SQLite for local) via Drizzle. Tables: residents, memories, events (mirrors HCS with consensus timestamp and sequence number), markets, positions_snapshot, receipts, laws, votes, proof_links, metrics.

### 2.3 Data flow per tick

1. world advances the clock and picks which agents act this tick (event-driven, see section 4).
2. Each acting agent gets a perception bundle, calls decide(), returns one structured action.
3. Engine validates and applies the action, emits world events.
4. Events are written to HCS (batched per tick to save calls), stored locally with consensus timestamp once confirmed.
5. Gazette checks whether a storyline deserves a market; if yes, opens one via MarketFactory and announces it on HCS.
6. ENS gateway store updates each resident's records (odds, mood, wealth, honesty, sanctions).
7. Web clients receive the tick over websocket.

## 3. Smart contracts (Foundry)

### 3.1 Contracts

- TestUSDC: mintable ERC20 with a public faucet capped per address per day.
- OutcomeMarket: binary market. Mint a complete set (1 YES + 1 NO) for 1 USDC, burn a complete set for 1 USDC, resolve(outcome) callable only by the resolver role, redeem() after resolution. Stores closeTime, subjects (resident ids the market is about), questionHash, hcsSequence of the opening event.
- MarketFactory: deploys markets, creates and initializes the YES/USDC v4 pool with the hook, seeds initial liquidity from the treasury at the Gazette's opening probability.
- ResidentRegistry: maps EVM address to resident id and ENS namehash. Written by the town admin when a resident is created or moves in.
- LawRegistry: active laws and parameters. Only the council executor (a role held by the world service, which acts only after an HCS-logged vote passes) can enact or repeal.
- OddsvilleHook (Uniswap v4):
  - beforeSwap:
    - Time gate: revert MarketClosed if block.timestamp >= closeTime (closeTime is set by the relayer from the HCS consensus timestamp of the event that closes the market).
    - Insider Gate law: if active and the swapper (resolve the real trader via hookData signed by the trader, or require trades through a MarketRouter that passes msg.sender) is a resident listed in the market's subjects, revert InsiderBlocked.
    - Cooling-off law: if active, revert CoolingOff for a resident who received an x402 payment about this market within N minutes (relayer writes these flags).
    - Dynamic fee hook: when the Bribe Tax law is active, flagged addresses pay a higher fee.
  - afterSwap: emit Trade(market, trader, residentId, isBuy, amount, priceAfter) for the integrity lab.
  - Use the v4 template's hook address mining for the correct permission bits. Read the current v4 docs first.
- Foundry tests for every gate, including the exact revert selector InsiderBlocked. The demo depends on this revert showing in the explorer.

### 3.2 Law menu (fixed, no free-form laws)

- Insider Gate: residents cannot trade markets about themselves.
- Cooling-off: a resident paid via x402 about a market cannot trade it for N minutes.
- Bribe Disclosure: any x402 payment to a resident tagged as a bribe is published to HCS immediately and shown in the Gazette.
- Bribe Tax: wallets flagged for bribery pay a higher swap fee.
- Market Pause: pause all markets about a named resident until the next day.

## 4. Agents

### 4.1 Model adapter

- decide(agentId, context): Promise<Action> in packages/agents. Default provider Gemini via its official SDK with structured output (response schema) matching the zod Action union. Provider is swappable by config.
- Tiers: routine (cheapest Flash-Lite class model), important (Flash class) for Gazette, council debates, lie/bribe decisions. Model names come from config, verified against current Gemini docs.
- Use context caching for long persona/system prompts if supported for the chosen model.
- Temperature low (0.3) by default; 0.1 in director mode.
- Budget guard: daily call and token cap from env. When 80% is reached, slow the clock; at 100%, switch residents to rule-based idle behavior and alert in the director console.
- Retries with backoff; malformed output becomes idle.
- Keys loaded from 1Claw vault at startup (Gemini key, treasury keys, resident keys). Fall back to .env only in local dev. Document both.

### 4.2 Action schema (residents)

move, talk(to, text), work, buy(item), answer_paid_question(questionId, mode: truth|lie|refuse, text), accept_bribe(bribeId, accept: bool), trade(marketId, side, amount), call_council(reason), vote(lawId, yes|no, speech), idle.

### 4.3 Resident design

- Persona file per resident: name, job, traits, goals, relationships, starting money, secrets (structured facts with ids), daily routine.
- Memory: rolling last 30 observations + one daily reflection (summary of important facts), stored in DB.
- Perception bundle each turn: location and nearby residents, recent heard dialogue, messages, pending paid questions and bribes, own positions, own odds read through the ENS resolution path (resolve name.oddsville.eth text records via the gateway, not a direct DB shortcut, so the reflexive loop really goes through ENS).
- When to think: only when something happens nearby, a paid question or bribe arrives, odds about them move more than 10 points, or a routine timer fires (about once per in-game hour). Everything else is rule-based (walking, working).
- Paid question flow: x402 payment verified, then LLM decides truth/lie/refuse with the question, its secrets, its positions and the amount. Generate salt, write hash(answer+salt) to HCS receipts topic, wait for HCS confirmation, then return the answer. Store salt for reveal.

### 4.4 Other agents

- Gazette: every in-game hour reads recent events, proposes up to one new market from market templates with machine-checkable resolution conditions (for example business_open(residentId, day), relationship_status(a,b) == "partners", resident_location(id) == "city", council_passes(lawId)), opening probability and headline. Writes headlines, the Reckoning, daily recap text.
- Traders (4): insider hunter (buys secrets, trades on answers), contrarian, momentum, and Vex, a short seller who bribes residents to sabotage outcomes. Traders trade via the Uniswap router and pay via x402 like any player.
- Council: residents in council mode, debate 1 to 2 rounds, then vote. Majority enacts the law: HCS vote record, then LawRegistry tx, then ENS sanction records if the law names an offender.
- Resolver: pure code. At close, evaluates the template condition against the world state as of the closing HCS consensus timestamp, calls resolve(), triggers redeem, posts the result and the receipt reveals to HCS.

## 5. ENS

- Parent: oddsville.eth on Sepolia (I will register it or tell you to use another available name). Set an offchain resolver that points to ens-gateway via CCIP-Read (EIP-3668, ENSIP-10). Use a current audited offchain resolver implementation and signing key; verify docs first.
- Subname per resident and per moved-in citizen. Text records: description, avatar, oddsville.job, oddsville.mood, oddsville.wealth, oddsville.honesty, oddsville.sanctions, oddsville.odds (JSON of open markets about them with current price), oddsville.x402 (endpoint URL), oddsville.hedera (account id), plus addr for the EVM wallet.
- Acceptance: resolving mara.oddsville.eth text records from a standard ENS library returns live values that change between ticks.

## 6. Web app (Next.js + Phaser)

Screens:

- Town: Phaser tilemap (use a free CC0 pixel tileset, credit it), resident sprites, speech bubbles, odds ticker at the top, HCS event ticker at the bottom, click a resident for their ENS profile, current odds and an "Ask (x402)" button.
- Markets: list with live price, sparkline, trade panel (via router), market rules and subjects.
- Gazette: front page, headlines, the Reckoning with HashScan proof links, daily recap archive.
- Move in: name + personality, creates the citizen, shows their ENS name and wallet.
- Integrity Lab: Brier score of market prices vs outcomes over time, before vs after each law, manipulation index (share of volume from residents trading their own markets plus bribe-linked trades), observer-effect comparison with the shadow town.
- Director console (password protected): load scenario, set clock speed ("broadcast speed" where one in-game day is about 60 seconds), trigger beats (open market, deliver question, call council), pause, budget status.
- Wallet connect for humans (EVM for trading, Hedera wallet or a custodial demo account for x402 payments; choose the simplest that works and record it).

Visual polish budget: legible at 1080p with browser zoom 125 to 150%.

## 7. Shadow town and stretch features

- Observer effect (planned, do it in Milestone 6): run a second engine instance from the same seed and scenario with markets disabled (no odds in perception, no paid questions). Compare storyline outcomes across N runs. Show "markets changed X of Y storylines".
- Daily Gazette broadcast (stretch): a 30-second narrated recap (TTS) with map screenshots, exported as MP4, auto-posted if I provide an X API key.

## 8. Milestones (build order with acceptance checks)

### M1, Day 1 to 2: Living town, publicly reachable

- Monorepo, shared schemas, engine with clock/map/movement/economy, 8 residents with personas, Gemini adapter with budget guard, HCS world topic writing, basic web map with bubbles, websocket.
- x402 residents server on Hedera testnet with one paid question flow end to end, including HCS receipt before answer.
- Gazette opens markets as an internal record (contracts come in M2).
- Deploy: web on Vercel (or similar), services on a single always-on host (Railway, Fly or a VPS) with Postgres.
- Accept: public URL shows the town moving; HashScan shows world events and at least one receipt; one paid question answered via x402 with a HashScan payment link.

### M2, Day 3 to 4: Markets on Uniswap and ENS

- Contracts, tests, deploy scripts, hook mining, MarketFactory creating v4 pools with seeded liquidity, MarketRouter, relayer mirroring close times and payment flags, resolver.
- ENS offchain resolver live with all records, residents reading their odds through ENS.
- Trade UI and trader agents trading.
- Accept: a market opens, traders swap through the hook, a closed market rejects swaps with MarketClosed, resolution and redeem work, mara.oddsville.eth resolves live odds.

### M3, Day 5: Lies, bribes, Reckoning, council, laws

- Bribe flow via x402, Vex behavior, receipt reveals at resolution, Reckoning page, honesty scores on ENS.
- Council trigger after a Reckoning that exposes a resident; debate, vote on HCS, LawRegistry enactment, ENS sanctions.
- Accept: in a seeded scenario, Dev lies, gets exposed, council passes Insider Gate, Dev's next swap on his own market reverts InsiderBlocked with an explorer link.

### M4, Day 6 (morning): Move in

- Citizen creation: Hedera account (sponsored by treasury), EVM wallet (custodial for demo, exportable), ENS subname, persona, spawn on map.
- Accept: a new citizen appears within 60 seconds, resolvable on ENS, answerable via x402.

### M5, Day 6: Director mode and scenarios

- scenarios/hero-bakery.json with the hero storyline: Mara and Dev run a bakery, Dev secretly applies to a city job and holds NO shares, Vex bribes Dev to quit, Dev's sister knows the truth. Beats can be triggered in order.
- Accept: the full hero arc plays in under 4 minutes of broadcast-speed time, three times in a row with consistent beats.

### M6, Day 7: Integrity Lab and shadow town

- Metrics pipeline from Trade events and world events, charts, shadow-town runs, observer-effect summary.
- Accept: charts render from real live-week data plus the hero runs.

### M7, Day 7 to 8: Submission package

- README: what it is, how it works, architecture diagram (Mermaid), per-sponsor sections, proof table generated from proof_links (feature, network, tx/link), how to run locally, honesty note ("hero storyline seeded via director mode; live-week stats organic").
- docs/DEMO_SCRIPT.md with the 3:45 shot list (section 9) and three 60 to 90 second sponsor-cut scripts (Hedera, ENS, Uniswap).
- Smoke test script that runs the whole loop against testnets.
- Accept: fresh clone + env + pnpm setup && pnpm dev works locally; all proof links open.

Day 8 is buffer. Keep it free.

## 9. Demo video target (build so these shots are possible)

Max 4 minutes, do not speed up footage; use broadcast speed instead.

- 0:00 to 0:20 Town alive, live-week counters.
- 0:20 to 0:40 Gazette opens "Bakery opens by Day 3?" at 70%.
- 0:40 to 1:10 Paid question to Dev via x402, lie, HCS receipt, Vex's bribe, sister leaks truth, odds crash to 35%.
- 1:10 to 1:30 Mara reads her ENS odds, confronts Dev, odds bounce.
- 1:30 to 1:55 Resolution from HCS, Reckoning shows hash match, honesty drops on ENS.
- 1:55 to 2:35 Council debate, vote on HCS, Insider Gate enacted, Dev's swap reverts InsiderBlocked, sanction on ENS.
- 2:35 to 2:55 Move-in flow.
- 2:55 to 3:25 Integrity Lab: before/after law, observer effect.
- 3:25 to 3:45 Architecture diagram, end card with live URL.

Every shot needs a visible on-chain proof link overlay option in the UI (a small "proof" chip that opens the explorer).

## 10. Environment and secrets

Create .env.example with every variable documented. Secrets live in 1Claw in production. Expect from me: Hedera testnet operator account and key, Gemini API key with billing, Sepolia RPC and a funded deployer key, Uniswap-testnet RPC and funded deployer key, ENS parent name, 1Claw agent credentials. Tell me exactly which faucet or step is needed when something is missing.

## 11. Guardrails

- All value is testnet only. Never point anything at mainnet.
- The resolver never uses an LLM.
- Laws come only from the fixed menu.
- If an external dependency fails (facilitator down, RPC flaky), degrade gracefully and keep the town running; queue on-chain writes and retry.
- Keep total LLM spend under the env budget; the town must survive a week unattended.

## 12. Timing rule (added Nov 30)

Docs and planning start Nov 30. Code may start Dec 1 but stays local (no public repo, no deploys) until the event opens Dec 3.

## 13. Decisions override (added Dec 1)

Where docs/DECISIONS.md differs from this brief, DECISIONS.md wins. Prize requirements are in docs/PRIZES.md.

## 14. Model and effort gate (added Dec 1)

At the start of every task (trivial one-line tasks excepted): recommend a model and effort level with one line of reasoning, then end the turn and wait. Do no other work on the task until the user replies. The user switches with /model and /effort, or says to continue as is.

## 15. Replan (Dec 3), overrides everything above
- Hacking window: Dec 3 22:30 IST to Dec 6 22:30 IST. Hard freeze Dec 6 16:00 IST.
- The plan is the REBUILD PLAN in .Codex/scratchpad.md; it replaces the milestones in section 8.
- All code is written fresh. Do not open or copy anything from ../oddsville.
- AGENTS.md, docs/, .Codex/, mockups/ and .env stay out of git.
- Verification is at the end of each day and at checkpoints, not after every task.
