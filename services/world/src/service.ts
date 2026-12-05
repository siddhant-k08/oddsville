import { adminRoutes } from "./admin";
import { addGift, addProofLink, closingConsensus, decidingConsensus, findGuest, hasGifts, recentEvents, pendingCount, recentConfirmed, type Db, loadState, saveState } from "@oddsville/db";
import type { Scenario, WorldConfig } from "@oddsville/engine";
import type { Effect } from "@oddsville/engine";
import { createKeeper, ensProfile, etherscanTx, type Keeper, type Namer, type RecordStore } from "@oddsville/ens";
import { noAsset, type HederaMarkets, type Venue } from "@oddsville/uniswap";
import { assetDecimals, assetName, createDrainer, hashscanTopic, NETWORK, type Balances, type Submit, type TopicIds, fromBaseUnits } from "@oddsville/hedera";
import type { About, WorldEvent, Market } from "@oddsville/shared";
import type { FacilitatorClient } from "@x402/core/server";
import type { Hono } from "hono";
import { demoRoutes, type Pay, type PayTip } from "./ask/demo";
import { createRefunder } from "./tips/refunder";
import { createPartnerBuyer, type Partner } from "./partners/buyer";
import { createBettors, type BettorDesk } from "./bettors";
import { agentFileRoutes } from "./agent-files";
import { reckoning } from "./reckoning";
import { createTrader } from "./defi/trader";
import { createDesk } from "./ask/desk";
import { createRateLimit } from "./ask/limit";
import { askRoutes } from "./ask/routes";
import { createBroker } from "./broker/broker";
import { createLoop } from "./loop";
import { createGuestDesk } from "./guests/desk";
import { guestRoutes } from "./guests/routes";
import { startServer } from "./server";
import { openTown, type Brain } from "./town";
import { groupLog } from "./view";

const LOG_ROWS = 100;
const GRACE_MS = 2000;
const BROKER_MS = 30_000;
const ENS_MS = 60_000;
const POOLS_MS = 30_000;
/** A resident trades at most this often, whatever their mind says. */
const TRADE_GAP_MS = 10 * 60_000;
const HOUR_MS = 60 * 60 * 1000;
const REFUND_MS = 60_000;
const BETTORS_MS = 10 * 60_000;
const BETTORS_KEY = "ens.bettors";
const DEFI_MS = 90_000;

/** A resident's shares in one market, in whole tokens. */
async function holdingOf(venue: Venue, residentId: string, marketId: string) {
  const address = venue.residentAddress(residentId);
  const held = (await venue.holdings([address])).get(address.toLowerCase());
  const tokens = (units: bigint | undefined) => Math.round(Number((units ?? 0n) / 10n ** 16n)) / 100;
  return { yes: tokens(held?.get(marketId)), no: tokens(held?.get(noAsset(marketId))) };
}

/**
 * The broker's trading record: every decision, and for trades on settled markets whether the side won.
 * Shares are worth 1 ODD if they won, 0 if not; `staked` is the ODD put in.
 */
export async function defiRecord(db: Db, markets: Market[]) {
  const decisions = (await recentEvents(db, ["defi_decision"], 500)).flatMap((e) => (e.type === "defi_decision" ? [e] : []));
  const outcome = new Map(markets.filter((m) => m.status === "resolved" && !m.cancelled).map((m) => [m.id, m.outcome]));
  const settled = decisions.filter((d) => d.action !== "hold" && outcome.has(d.marketId));
  const won = settled.filter((d) => (d.action === "buy_yes" ? "yes" : "no") === outcome.get(d.marketId));
  return {
    record: {
      decisions: decisions.length,
      held: decisions.filter((d) => d.action === "hold").length,
      heldByCode: decisions.filter((d) => d.heldBy).length,
      trades: decisions.length - decisions.filter((d) => d.action === "hold").length,
      settled: settled.length,
      won: won.length,
      staked: decisions.reduce((sum, d) => sum + d.amount, 0),
    },
    decisions: decisions.slice(-50),
  };
}

/** Most demo questions paid in an hour, whoever asks. */
const DEMO_OVERALL = 60;

export type AskOptions = {
  scenario: Scenario;
  facilitator: FacilitatorClient;
  payTo: string;
  /** Residents' own Hedera accounts, which their paid questions pay into. */
  accounts?: Record<string, string>;
  /** The town's public address, for the files agents' identities point to. */
  publicUrl?: string;
  asset: string;
  amount: string;
  priceLabel: string;
  ownAccounts: string[];
  demo?: { pay: Pay & { tip?: PayTip }; perHour: number };
  /** Our demo wallet's account, whose tips are refunded to the visitor's guest wallet. */
  demoPayer?: string;
  /** Other teams' agents the broker buys from, and how it pays them. */
  partners?: { list: Partner[]; pay: Parameters<typeof createPartnerBuyer>[0]["pay"]; everyMs: number };
  /** Sends a missed tip's price back from the resident's own Hedera account. */
  refundUsdc?: (residentId: string, to: string, amount: bigint) => Promise<string>;
  /** Gives the scenario's broker an account and books of their own. */
  broker?: { accountId: string; submit: Submit; pay: Pay & { tip?: PayTip }; balances: () => Promise<Balances> };
};

type Options = {
  db: Db;
  config: WorldConfig;
  brain: Brain;
  submit: Submit;
  topics: TopicIds;
  port: number;
  tickMs: number;
  drainMs?: number;
  /** Turns the Gazette on. */
  gazette?: Scenario;
  /** Residents' records on ENS. They think with the odds read from there. */
  ens?: {
    store: RecordStore;
    parent: string;
    writes: boolean;
    perHour: number;
    everyMs?: number;
    /** Whether a resident has a name with records yet. Newcomers get theirs a few minutes after moving in. */
    hasName: (residentId: string) => boolean;
    /** Names newcomers at runtime; only where this town writes to ENS. */
    namer?: Namer;
  };
  /** Paid questions. Left out, the town runs without them. */
  ask?: AskOptions;
  /** The built web app, served from the same address. */
  web?: string;
  /** The secret for the moderation routes. Left out, there are none. */
  adminToken?: string;
  /** Markets as Uniswap v4 pools. Residents trade there and the pool price is the town's odds. */
  /** The town's markets on Hedera's EVM, which the broker trades. */
  defi?: { markets: HederaMarkets; contracts: { odd: string; book: string; pool: string }; buyTips: boolean; everyMs?: number };
  uniswap?: { venue: Venue; contracts: { odd: string; hook: string; book?: string; swapRouter?: string }; everyMs?: number };
  log: (message: string) => void;
};

const describeError = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The one always-on process: the tick loop, the HCS queue and the public server. */
export async function startService(options: Options) {
  const { db, config, brain, submit, topics, port, tickMs, drainMs = 3000, gazette, ens, ask, web, uniswap, defi, adminToken, log } = options;
  // News that arrives between ticks is pushed out like a tick.
  const publish = (events: WorldEvent[]) => {
    server.broadcast({ type: "tick", view: view(), events });
    for (const event of events) {
      if (event.type === "resident_arrived") void ens?.namer?.name(event.residentId, event.name, event.job);
      if (event.type === "resident_left") void ens?.namer?.moveAway(event.residentId, event.name);
    }
  };
  let keeper: Keeper | undefined;
  const odds = () => keeper?.odds() ?? {};
  const venue = uniswap?.venue;
  const lastTrade = new Map<string, number>();
  function onTrade(effect: Effect) {
    if (!venue) return;
    const since = Date.now() - (lastTrade.get(effect.residentId) ?? 0);
    if (since < TRADE_GAP_MS) return;
    lastTrade.set(effect.residentId, Date.now());
    venue
      .trade(effect)
      .then(async (done) => {
        if (!done) return log(`uniswap: ${effect.residentId} could not trade ${effect.marketId}`);
        const { residentId, marketId, side } = effect;
        await town.recordTrade({ residentId, marketId, side, amount: done.spent, priceAfter: done.priceAfter, txRef: done.hash });
        log(`uniswap: ${effect.residentId} bought ${effect.side.toUpperCase()} on ${effect.marketId}, now ${Math.round(done.priceAfter * 100)}%`);
      })
      .catch((error: unknown) => log(`uniswap: trade by ${effect.residentId} failed: ${describeError(error)}`));
  }
  const town = await openTown({
    db,
    config,
    brain,
    log,
    odds,
    onNews: publish,
    ...(venue ? { prices: () => venue.prices(), onTrade } : {}),
    ...(gazette ? { gazette } : {}),
  });
  if (ens) {
    keeper = createKeeper({
      store: ens.store,
      facts: async () => (await town.facts()).filter((f) => ens.hasName(f.residentId)),
      perHour: ens.perHour,
      log,
      onWrite: (_residentId, hash) => addProofLink(db, { feature: "ens_record", network: "sepolia", ref: hash, url: etherscanTx(hash) }),
    });
  }
  for (const topicId of [topics.world, topics.receipts, ...(topics.ledger ? [topics.ledger] : [])]) {
    await addProofLink(db, { feature: "hcs_topic", network: NETWORK, ref: topicId, url: hashscanTopic(topicId) });
  }
  const drain = createDrainer({ db, submit, topics, onError: (m) => log(`hcs: ${m}`) });

  const startedAt = Date.now();
  const stats = { ticks: 0, tickErrors: 0, lastTickAt: startedAt, hcs: { sent: 0, failures: 0 } };
  // The clock slows down when the day's model quota is nearly spent.
  const interval = () => tickMs * town.status().llm.slowdown;
  // Newcomers whose names were not finished before a restart get them now.
  for (const r of town.view().residents) if (r.by && !ens?.hasName(r.id)) void ens?.namer?.name(r.id, r.name, r.job);
  // Newcomers from before a restart trade too.
  for (const { id } of town.view().residents) venue?.addResident(id);
  // The leaderboard opens with everyone level: whatever residents already hold counts as given.
  if (venue && !(await hasGifts(db))) {
    const owners = town.view().residents.map((r) => venue.residentAddress(r.id));
    const held = await venue.holdings(owners);
    for (const owner of owners) {
      for (const [asset, amount] of held.get(owner.toLowerCase()) ?? []) {
        if (amount > 0n) await addGift(db, { owner, asset, amount });
      }
    }
  }

  const poolLinks = () =>
    Object.fromEntries(
      Object.values(venue?.pools() ?? {}).flatMap((p) => (p.poolId && p.liquidity ? [[p.marketId, { yes: p.yes, poolId: p.poolId }]] : [])),
    );
  const view = () => ({ ...town.view(), tickMs: interval(), ...(venue ? { prices: venue.prices(), pools: poolLinks() } : {}) });
  const readLog = async () => groupLog(await recentConfirmed(db, LOG_ROWS));

  async function health() {
    const queued = await pendingCount(db).catch(() => null);
    return {
      ok: Date.now() - stats.lastTickAt < 3 * interval() + 60_000,
      uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
      ticks: stats.ticks,
      tickErrors: stats.tickErrors,
      hcs: { ...stats.hcs, queued },
      ...town.status(),
    };
  }

  const broker = ask?.broker
    ? createBroker({ db, town, scenario: ask.scenario, asset: ask.asset, basePrice: ask.amount, ownAccounts: ask.ownAccounts, log, ...ask.broker })
    : undefined;

  // Visitors' wallets, and ENS names for the ones who won where this town writes to ENS.
  let bettors: BettorDesk | undefined;
  const guests = uniswap ? createGuestDesk({ db, venue: uniswap.venue, town, log, reserved: (id) => bettors?.taken(id) ?? false }) : undefined;
  if (uniswap && guests && ens?.namer) {
    bettors = await createBettors({
      db,
      town,
      venue: uniswap.venue,
      parent: ens.parent,
      standings: guests.standings,
      ens: ens.namer.bettor,
      load: () => loadState(db, BETTORS_KEY),
      save: (saved) => saveState(db, BETTORS_KEY, saved),
      log,
    });
  }

  const about: About = {
    ask: ask
      ? { asset: ask.asset, amount: ask.amount, symbol: assetName(ask.asset), decimals: assetDecimals(ask.asset), demo: ask.demo !== undefined }
      : null,
    broker: broker && ask ? ask.scenario.brokerId : null,
    ens: ens ? { parent: ens.parent } : null,
    ...(ask?.accounts ? { accounts: ask.accounts } : {}),
  };

  function mountPaid(app: Hono, options: AskOptions) {
    const { demo, facilitator, payTo, accounts, asset, amount, scenario, ownAccounts } = options;
    const desk = createDesk({
      db,
      town,
      scenario,
      submit,
      receiptsTopic: topics.receipts,
      asset,
      ownAccounts,
      log,
      ...(broker ? { broker } : {}),
      ...(uniswap ? { holdingOf: (residentId: string, marketId: string) => holdingOf(uniswap.venue, residentId, marketId) } : {}),
    });
    app.route("/", askRoutes({ desk, town, facilitator, payTo, ...(accounts ? { accounts } : {}), asset, amount, onRecorded: publish, log }));
    if (broker) app.get("/broker", async (c) => c.json(await broker.view()));
    if (demo) {
      const allow = createRateLimit({ perVisitor: demo.perHour, overall: DEMO_OVERALL, windowMs: HOUR_MS });
      const venue = uniswap?.venue;
      // A web tip needs a guest wallet to refund; the token is only ever turned into its address here.
      const guestOf = venue
        ? async (token: string) => {
            if (!/^[0-9a-f]{64}$/.test(token)) return undefined;
            const address = venue.guestAddress(token).toLowerCase();
            return (await findGuest(db, address)) ? address : undefined;
          }
        : undefined;
      app.route("/", demoRoutes({ has: town.has, pay: demo.pay, ...(guestOf ? { guestOf } : {}), allow, log }));
    }
  }

  function mountEns(app: Hono, { parent, writes }: NonNullable<Options["ens"]>) {
    app.get("/ens", (c) =>
      c.json({
        parent,
        writes,
        residents: town.view().residents.map(({ id }) => {
          const name = `${id}.${parent}`;
          return { id, name, named: ens?.hasName(id) ?? false, profile: ensProfile(name), records: keeper?.records(id) ?? {} };
        }),
      }),
    );
  }

  const server: Awaited<ReturnType<typeof startServer>> = await startServer({
    port,
    health,
    snapshot: async () => ({ ...view(), log: await readLog(), about }),
    ...(web ? { web } : {}),
    mount: (app: Hono) => {
      if (ask) mountPaid(app, ask);
      if (ask?.accounts && ask.publicUrl) {
        const price = `${fromBaseUnits(ask.amount, ask.asset)} ${assetName(ask.asset)}`;
        app.route("/", agentFileRoutes({ town, parent: ens?.parent ?? "oddsville.eth", base: ask.publicUrl, accounts: ask.accounts, asset: ask.asset, price }));
      }
      if (ens) mountEns(app, ens);
      if (adminToken) app.route("/", adminRoutes({ token: adminToken, db, town, log }));
      app.get("/reckoning", async (c) => {
        const view = town.view();
        const names = Object.fromEntries(view.residents.map((r) => [r.id, r.name]));
        return c.json({ ...(await reckoning(db, view.markets, names)), broker: broker ? (await broker.view()).totals : null, ...(defi ? await defiRecord(db, view.markets) : {}) });
      });
      if (defi) {
        app.get("/defi", async (c) =>
          c.json({ ...defi.contracts, trader: defi.markets.trader, pools: defi.markets.pools(), ...(await defiRecord(db, town.view().markets)) }),
        );
      }
      if (uniswap) {
        app.get("/uniswap", (c) => c.json({ ...uniswap.contracts, pools: uniswap.venue.pools(), prices: uniswap.venue.prices() }));
        if (guests) app.route("/", guestRoutes(guests, log, bettors));
      }
    },
  });

  // Sepolia is slow, so records are written and read on their own clock.
  const records = ens
    ? createLoop({
        delayMs: () => ens.everyMs ?? ENS_MS,
        run: async () => {
          if (ens.writes) await keeper?.sync();
          await keeper?.readOdds();
        },
        onError: (e) => log(`ens: ${describeError(e)}`),
      })
    : undefined;

  const markets = uniswap
    ? createLoop({
        delayMs: () => uniswap.everyMs ?? POOLS_MS,
        run: async () => {
          await uniswap.venue.sync(town.view().markets, {
            closing: (marketId) => closingConsensus(db, marketId),
            deciding: (market) => decidingConsensus(db, market),
          });
          await uniswap.venue.readPrices();
        },
        onError: (e) => log(`uniswap: ${describeError(e)}`),
      })
    : undefined;

  const bettorLoop = bettors ? createLoop({ run: bettors.sync, delayMs: () => BETTORS_MS, onError: (e) => log(`bettors: ${describeError(e)}`) }) : undefined;

  // Tips that missed, or whose market was called off, are paid back once their verdict is in.
  const refunder = ask?.refundUsdc
    ? createRefunder({
        db,
        town,
        demoPayer: ask.demoPayer,
        refundUsdc: ask.refundUsdc,
        onRefund: async ({ residentId, to, amount, asset, ref }) => {
          if (!broker || asset === "ODD") return;
          const entry = { asset, amount, ref, counted: false };
          if (to === broker.accountId) await broker.record({ kind: "revenue", item: "refund_in", counterparty: residentId, ...entry });
          else if (residentId === broker.residentId) await broker.record({ kind: "cost", item: "refund_out", counterparty: to, ...entry });
        },
        ...(uniswap ? { refundOdd: (address: `0x${string}`, amount: bigint) => uniswap.venue.refund(address, amount) } : {}),
        log,
      })
    : undefined;
  const refunds = refunder ? createLoop({ run: refunder.run, delayMs: () => REFUND_MS, onError: (e) => log(`tips: ${describeError(e)}`) }) : undefined;

  // The broker's own trading on Hedera: markets are mirrored there, then it decides, then results are settled.
  const buyTip = defi?.buyTips ? ask?.broker?.pay.tip : undefined;
  const desk =
    defi && broker && ask
      ? createTrader({
          db,
          town,
          markets: defi.markets,
          residentId: broker.residentId,
          sellers: Object.keys(ask.accounts ?? {}),
          ...(buyTip ? { data: { buyTip, canAfford: broker.canAfford, price: ask.amount, asset: ask.asset } } : {}),
          book: broker.record,
          log,
        })
      : undefined;
  const hedera =
    defi && desk
      ? createLoop({
          delayMs: () => defi.everyMs ?? DEFI_MS,
          run: async () => {
            await defi.markets.sync(town.view().markets, (market) => decidingConsensus(db, market));
            await desk.run();
          },
          onError: (e) => log(`defi: ${describeError(e)}`),
        })
      : undefined;

  const partnerBuyer =
    broker && ask?.partners && ask.partners.list.length > 0
      ? createPartnerBuyer({
          partners: ask.partners.list,
          pay: ask.partners.pay,
          everyMs: ask.partners.everyMs,
          book: broker.record,
          remember: (note) => town.remember(broker.residentId, note),
          log,
        })
      : undefined;
  const partnerLoop = partnerBuyer ? createLoop({ run: partnerBuyer.run, delayMs: () => 60_000, onError: (e) => log(`partners: ${describeError(e)}`) }) : undefined;

  const trader = broker
    ? createLoop({ run: broker.buyTip, delayMs: () => BROKER_MS, onError: (e) => log(`broker: ${describeError(e)}`) })
    : undefined;

  const ticker = createLoop({
    delayMs: interval,
    run: async () => {
      const { events, rejected } = await town.step();
      stats.ticks++;
      stats.lastTickAt = Date.now();
      publish(events);
      const { day, minute } = town.view().clock;
      const time = `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
      const refusals = rejected.map((r) => `${r.residentId}: ${r.reason}`).join("; ");
      log(`day ${day} ${time} events=${events.length}${refusals ? ` refused (${refusals})` : ""}`);
    },
    onError: (error) => {
      stats.tickErrors++;
      log(`tick failed, will retry: ${describeError(error)}`);
    },
  });

  const sender = createLoop({
    delayMs: () => drainMs,
    run: async () => {
      const { sent, failed } = await drain();
      stats.hcs.sent += sent;
      if (failed) stats.hcs.failures++;
      if (sent > 0) server.broadcast({ type: "log", entries: await readLog() });
    },
    onError: (error) => log(`hcs queue: ${describeError(error)}`),
  });

  return {
    port: server.port,
    async stop() {
      await Promise.all([ticker.stop(), sender.stop(), trader?.stop(), refunds?.stop(), bettorLoop?.stop(), partnerLoop?.stop(), hedera?.stop(), records?.stop(), markets?.stop()]);
      await server.close();
      // A slow model is not worth waiting for: its residents will think again after a restart.
      await Promise.race([town.idle(), new Promise((done) => setTimeout(done, GRACE_MS).unref())]);
    },
  };
}
export type Service = Awaited<ReturnType<typeof startService>>;
