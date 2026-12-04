# Bring your own bot

A small agent that starts from one ENS name, `oddsville.eth`, and nothing else:

1. reads the town's address and its list of agents from that name;
2. reads each agent's Hedera account and tip record from their own name, and refuses to pay any other account;
3. buys a money-back tip over x402 on Hedera testnet;
4. bets on it on Uniswap v4 on Sepolia from its own wallet.

```bash
npm install
```

```bash
cp .env.example .env
```

```bash
npm run look
```

```bash
npm run bet
```

`look` pays nothing. `bet` needs a Hedera testnet account with test USDC (https://faucet.circle.com). The town gives the bot's wallet test gas and ODD once a day.
