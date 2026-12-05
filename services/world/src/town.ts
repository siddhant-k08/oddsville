import {
  AgentsState,
  answerQuestion,
  sellTip,
  decideTrade,
  type TradeRequest,
  attend,
  createAgentsState,
  dueResidents,
  gazetteDue,
  marketCandidates,
  newsLine,
  NEWSWORTHY,
  observe,
  nudge,
  remember,
  townTurn,
  Usage,
  writeCharacter,
  writeMarket,
  type Budget,
  type Llm,
} from "@oddsville/agents";
import {
  hasEvents,
  loadState,
  markRevealed,
  judgeTips,
  type Verdict,
  recentEvents,
  revealedAnswers,
  tipRecords,
  saveState,
  unrevealedReceipts,
  type Db,
} from "@oddsville/db";
import {
  createWorld,
  findResident,
  inBand,
  simulateOdds,
  openMarket,
  recordPaidAnswer,
  recordReveals,
  recordTrade,
  recordVisitorTrade,
  relationshipOf,
  startSeason,
  recordTipRefund,
  recordDefiDecision,
  sendResident,
  suggestionTemplate,
  moveIn as arrive,
  moveInRefusal,
  cancelMarket,
  renameVisitor,
  sendAway,
  tick,
  World,
  type Decisions,
  type Effect,
  type Scenario,
  type Trade,
  type VisitorTrade,
  type ScriptedAnswer,
  WorldConfig,
} from "@oddsville/engine";
import { recordEvents } from "@oddsville/hedera";
import type { TownFacts } from "@oddsville/ens";
import { checkNewcomerName, checkPersonality, JOBS, type Market, type Destination, type MarketTemplate, type MoveIn, type SuggestedBy, type Suggestion, type WorldEvent } from "@oddsville/shared";
import { z } from "zod";
import { publicView } from "./view";

const KEY = "town";
const Saved = z.object({ world: World, minds: AgentsState, usage: Usage });

/** Builds the model client around whatever quota today has already used. */
export type Brain = (usage: Usage) => { llm: Llm; budget: Budget };

const NEWS_ITEMS = 30;

type Options = {
  db: Db;
  config: WorldConfig;
  brain: Brain;
  /** Turns the Gazette on, with the scenario's seeded first market. */
  gazette?: Scenario;
  /** YES price by market id, as residents read it from ENS. */
  odds?: () => Record<string, number>;
  /** YES price by market id on the market's pool, when markets trade on chain. */
  prices?: () => Record<string, number>;
  /** A resident decided to trade. The trade only happens once the chain confirms it. */
  onTrade?: (effect: Effect) => void;
  /** Events that happen between ticks, such as a new market. */
  onNews?: (events: WorldEvent[]) => void;
  /** How the town prices a question; simulation by default. Tests pass a fixed price. */
  price?: typeof simulateOdds;
  log?: (message: string) => void;
};

async function restore(db: Db, config: WorldConfig): Promise<z.infer<typeof Saved> & { fresh?: boolean }> {
  const stored = await loadState(db, KEY);
  if (stored !== undefined) {
    const saved = Saved.parse(stored);
    // The scenario decides what moves the stories, so a town saved earlier takes the drivers as they are now.
    saved.world.drivers = WorldConfig.parse(config).drivers;
    return saved;
  }
  if (await hasEvents(db)) {
    throw new Error("this database already holds a town's events but no saved town; use a fresh database");
  }
  const world = createWorld(config);
  return { world, minds: createAgentsState(world), usage: {}, fresh: true };
}

/**
 * The running town. A step is one tick, saved together with its events or not at all.
 * Model calls run alongside and their decisions join a later tick, so a step never waits.
 */
export async function openTown(options: Options) {
  const { db, config, brain, gazette, odds = () => ({}), prices = () => ({}), onTrade, onNews, price = simulateOdds, log = () => {} } = options;
  const livePrice = (marketId: string): number | undefined => (prices() as Record<string, number>)[marketId] ?? (odds() as Record<string, number>)[marketId];
  const saved = await restore(db, config);
  const { llm, budget } = brain(saved.usage);
  let { world, minds } = saved;
  let pending: Decisions = {};
  let thinking: Promise<void> | undefined;
  let printing: Promise<void> | undefined;
  const turns = { ok: 0, failed: 0, byModel: {} as Record<string, number> };
  let refused = 0;
  let last: Promise<unknown> = Promise.resolve();

  /** Changes to the town run one after another, so two never build on the same state. */
  function exclusive<T>(work: () => Promise<T>): Promise<T> {
    const result = last.then(work);
    last = result.catch(() => {});
    return result;
  }

  async function commit(next: World, nextMinds: AgentsState, events: WorldEvent[], also?: (tx: Db) => Promise<void>) {
    await db.transaction(async (tx) => {
      await also?.(tx);
      await recordEvents(tx, events);
      await saveState(tx, KEY, { world: next, minds: nextMinds, usage: budget.snapshot() });
    });
    world = next;
    minds = nextMinds;
  }

  // A town started from scratch says so first, so the HCS topic marks where each season begins.
  if (saved.fresh) {
    const started = startSeason(world, config.season, config.scenarioId);
    await commit(started.world, minds, started.events);
  }

  function think(ids: string[]) {
    thinking = townTurn(llm, world, minds, ids, odds())
      .then((turn) => {
        if (turn.ok) {
          turns.ok++;
          turns.byModel[turn.model] = (turns.byModel[turn.model] ?? 0) + 1;
        } else turns.failed++;
        log(`turn for ${ids.join(",")}: ${turn.ok ? `ok via ${turn.model}` : turn.reason}`);
        pending = { ...pending, ...turn.decisions };
      })
      .catch((error: unknown) => {
        turns.failed++;
        log(`turn failed: ${error instanceof Error ? error.message : String(error)}`);
      })
      .finally(() => {
        thinking = undefined;
      });
  }

  /**
   * When markets resolve, paid answers about their subjects are opened. An answer stays sealed
   * while any market that was already running about that resident is still undecided, so a
   * shorter market cannot give away what people are still betting on. An answer nobody is
   * betting on is opened at the end of the following day, so none stays sealed for good.
   * A tip is opened as soon as its own market is decided, and code judges its call against the outcome.
   */
  async function reckon(after: World, events: WorldEvent[]) {
    const subjects = new Set(
      events.flatMap((event) =>
        event.type === "market_resolved" ? (after.markets.find((m) => m.id === event.marketId)?.subjects ?? []) : [],
      ),
    );
    const resolved = new Set(events.flatMap((event) => (event.type === "market_resolved" ? [event.marketId] : [])));
    const newDay = after.clock.minute === 0;
    const none = { world: after, events, revealed: [] as string[], judged: [] as { questionId: string; verdict: Verdict }[] };
    if (subjects.size === 0 && resolved.size === 0 && !newDay) return none;
    const marketOf = (id: string) => after.markets.find((m) => m.id === id);
    // Called-off markets are caught at the next new day.
    const decided = (id: string) => resolved.has(id) || (newDay && marketOf(id) !== undefined && marketOf(id)?.status !== "open");
    const sealed = (await unrevealedReceipts(db)).filter(({ residentId, askedDay, marketId }) =>
      marketId
        ? decided(marketId)
        : !after.markets.some((m) => m.status === "open" && m.subjects.includes(residentId) && (m.openedDay ?? 0) <= askedDay) &&
          (subjects.has(residentId) || (newDay && askedDay <= after.clock.day - 2)),
    );
    const judged = sealed.flatMap(({ questionId, marketId, call }) => {
      const market = marketId ? marketOf(marketId) : undefined;
      if (!market) return [];
      const verdict: Verdict = market.cancelled ? "void" : market.outcome === call ? "right" : "wrong";
      return [{ questionId, verdict }];
    });
    const opened = recordReveals(
      after,
      sealed.map(({ questionId, residentId, mode, answer, salt, commitment }) => ({
        questionId,
        residentId,
        mode,
        answer,
        salt,
        commitment,
      })),
    );
    return { world: opened.world, events: [...events, ...opened.events], revealed: sealed.map((r) => r.questionId), judged };
  }

  /** The town's odds for each question, by simulation. The event loop gets a turn between questions. */
  async function priced(templates: MarketTemplate[]) {
    const snapshot = world;
    const out: { template: MarketTemplate; odds: number }[] = [];
    for (const template of templates) {
      await new Promise((resolve) => setImmediate(resolve));
      out.push({ template, odds: price(snapshot, template.condition, template.closeDay) });
    }
    return out;
  }

  /** Opening odds from simulated odds: to the whole percent, inside what a market allows. */
  const opening = (odds: number) => Math.min(0.95, Math.max(0.05, Math.round(odds * 100) / 100));

  /**
   * One Gazette edition: at most one new market. Code prices every open question by simulating the town and keeps
   * only real questions (15% to 85%); the editor picks one and writes the headline. The first is the scenario's.
   */
  async function print(scenario: Scenario) {
    const seeded = world.markets.length === 0 ? scenario.openingMarket : undefined;
    const offered = marketCandidates(world);
    const wanted = seeded
      ? offered.filter((c) => c.condition.kind === "business_open" && c.condition.residentId === seeded.residentId)
      : offered;
    const candidates = (await priced(wanted)).filter((c) => inBand(c.odds));
    const [first] = candidates;
    if (!first) {
      log("the Gazette had nothing to print: every open question is too sure a thing");
      return;
    }
    const news = (await recentEvents(db, NEWSWORTHY, NEWS_ITEMS)).map((event) => newsLine(world, event));
    const written = await writeMarket(llm, { world, candidates, news });
    const pick = written.ok ? candidates.find((c) => c.template === written.template) : seeded ? first : undefined;
    const headline = written.ok ? written.headline : seeded?.headline;
    if (!pick || !headline) {
      log("the Gazette had nothing to print");
      return;
    }
    const openingProbability = opening(pick.odds);
    await exclusive(async () => {
      const result = openMarket(world, { ...pick.template, headline, openingProbability });
      await commit(result.world, observe(minds, result.world, result.events), result.events);
      log(`the Gazette opened a market: ${pick.template.question} (${Math.round(openingProbability * 100)}% yes, simulated)`);
      onNews?.(result.events);
    });
  }

  /** A visitor's market: code checks and prices it, the Gazette writes its headline, and it opens like any other. */
  async function suggest(suggestion: Suggestion, by: SuggestedBy): Promise<{ ok: true; market: Market } | { ok: false; reason: string }> {
    const checked = suggestionTemplate(world, suggestion);
    if (!checked.ok) return checked;
    const { template } = checked;
    const [price] = await priced([template]);
    if (!price) throw new Error("no price");
    if (!inBand(price.odds)) {
      return {
        ok: false,
        reason: `The town's simulation gives this ${Math.round(price.odds * 100)}% yes. That is too sure a thing to bet on; try another question or day.`,
      };
    }
    const news = (await recentEvents(db, NEWSWORTHY, NEWS_ITEMS)).map((event) => newsLine(world, event));
    const written = await writeMarket(llm, { world, candidates: [price], news });
    // Without the model the market still opens, with a plain headline.
    const headline = written.ok ? written.headline : `A visitor asks: ${template.question}`.slice(0, 140);
    const openingProbability = opening(price.odds);
    return exclusive(async () => {
      // The town may have moved on while the Gazette wrote.
      const again = suggestionTemplate(world, suggestion);
      if (!again.ok) return again;
      const result = openMarket(world, { ...again.template, headline, openingProbability, suggestedBy: by });
      await commit(result.world, observe(minds, result.world, result.events), result.events);
      log(`${by.name} suggested a market: ${template.question} (${Math.round(openingProbability * 100)}% yes, simulated)`);
      onNews?.(result.events);
      const market = world.markets.at(-1);
      if (!market) throw new Error("the market did not open");
      return { ok: true as const, market };
    });
  }

  /** A visitor's newcomer: code checks the choices, a model writes the character, and they move in. */
  async function moveIn(request: MoveIn, by: { name: string; address: string }): Promise<{ ok: true; residentId: string; written: boolean } | { ok: false; reason: string }> {
    const named = checkNewcomerName(request.name);
    if (!named.ok) return named;
    const personality = checkPersonality(request.personality);
    if (!personality.ok) return personality;
    const { id, name } = named.value;
    const mine = world.residents.find((r) => r.newcomer?.address === by.address);
    if (mine) return { ok: false, reason: `You already brought ${mine.persona.name} to Oddsville.` };
    const early = moveInRefusal(world, id, name);
    if (early) return { ok: false, reason: early };
    const job = JOBS.find((j) => j.id === request.job)?.label ?? request.job;
    const neighbours = world.residents.map((r) => r.persona.name);
    const { written, ...character } = await writeCharacter(llm, { name, job, personality: personality.value, neighbours });
    return exclusive(async () => {
      // Someone else may have taken the name or the last room while the character was written.
      const late = moveInRefusal(world, id, name);
      if (late) return { ok: false as const, reason: late };
      const result = arrive(world, { id, name, job: request.job, character, look: request.look, by: by.name, address: by.address });
      const withMind = { minds: { ...minds.minds, [id]: { memory: [], urgent: false } } };
      await commit(result.world, observe(withMind, result.world, result.events), result.events);
      log(`${by.name} moved ${name} in, a ${job.toLowerCase()}${written ? "" : " (plain character, no model)"}`);
      onNews?.(result.events);
      return { ok: true as const, residentId: id, written };
    });
  }

  /** A visitor's private word to their own newcomer: remembered as heard, and they think about it soon. */
  function whisper(address: string, text: string): Promise<{ ok: true; residentId: string } | { ok: false; reason: string }> {
    return exclusive(async () => {
      const mine = world.residents.find((r) => r.newcomer?.address === address && !r.newcomer.leaving);
      if (!mine) return { ok: false as const, reason: "You have no resident in town to whisper to." };
      const id = mine.persona.id;
      const heard = remember(minds, id, world.clock, `A voice only you can hear whispered: "${text}"`);
      await commit(world, nudge(heard, id), []);
      return { ok: true as const, residentId: id };
    });
  }

  /** A visitor sends their newcomer somewhere, or lets them be. The newcomer remembers who asked. */
  function send(address: string, to: Destination | null): Promise<{ ok: true; residentId: string } | { ok: false; reason: string }> {
    return exclusive(async () => {
      const mine = world.residents.find((r) => r.newcomer?.address === address && !r.newcomer.leaving);
      if (!mine) return { ok: false as const, reason: "You have no resident in town to send anywhere." };
      const id = mine.persona.id;
      const result = sendResident(world, id, to);
      const note = to ? `A voice only you can hear asked you to go to the ${to.replace("_", " ")} and stay a while. You went.` : "The voice said you may go where you like.";
      await commit(result.world, remember(minds, id, result.world.clock, note), result.events);
      onNews?.(result.events);
      return { ok: true as const, residentId: id };
    });
  }

  /** One admin or visitor change made from outside the tick, saved and pushed out like any news. */
  function change(apply: (current: World) => { world: World; events: WorldEvent[] }): Promise<{ ok: true } | { ok: false; reason: string }> {
    return exclusive(async () => {
      let result: { world: World; events: WorldEvent[] };
      try {
        result = apply(world);
      } catch (error) {
        return { ok: false as const, reason: error instanceof Error ? error.message : String(error) };
      }
      await commit(result.world, observe(minds, result.world, result.events), result.events);
      onNews?.(result.events);
      return { ok: true as const };
    });
  }

  async function step() {
    const decisions = pending;
    pending = {};
    try {
      const result = tick(world, decisions);
      const after = await reckon(result.world, result.events);
      const heard = observe(minds, after.world, after.events);
      const due = thinking || llm.status().exhausted ? [] : dueResidents(after.world, heard);
      await commit(after.world, attend(heard, due), after.events, async (tx) => {
        await markRevealed(tx, after.revealed);
        await judgeTips(tx, after.judged);
      });
      refused += result.rejected.length;
      // Trades need the chain; without one they are only noted.
      for (const effect of result.effects) {
        if (onTrade) onTrade(effect);
        else log(`ignored ${effect.type} by ${effect.residentId}`);
      }
      if (due.length > 0) think(due);
      if (gazette && !printing && gazetteDue(world.clock)) {
        printing = print(gazette)
          .catch((error: unknown) => log(`the Gazette failed: ${error instanceof Error ? error.message : String(error)}`))
          .finally(() => {
            printing = undefined;
          });
      }
      return { events: after.events, rejected: result.rejected };
    } catch (error) {
      pending = { ...decisions, ...pending };
      throw error;
    }
  }

  return {
    step: () => exclusive(step),
    suggest,
    moveIn,
    sendAway: (residentId: string) => change((current) => sendAway(current, residentId)),
    cancelMarket: (marketId: string) => change((current) => cancelMarket(current, marketId)),
    renameVisitor: (address: string, name: string) => change((current) => renameVisitor(current, address, name)),
    /** Every newcomer in town, with who brought them. */
    newcomers: () =>
      world.residents.flatMap(({ persona, newcomer }) =>
        newcomer ? [{ id: persona.id, name: persona.name, job: persona.job, by: newcomer.by, leaving: Boolean(newcomer.leaving) }] : [],
      ),
    whisper,
    send,
    has: (residentId: string) => findResident(world, residentId) !== undefined,
    /** Asks a resident how they will answer a paid question. Changes nothing yet. */
    consider: (residentId: string, question: string, price: string, script?: ScriptedAnswer) =>
      answerQuestion(llm, { world, state: minds, residentId, question, price, script, odds: odds() }),
    /** Asks a resident for their call on an open market. Changes nothing yet. */
    considerTip: async (residentId: string, marketId: string, price: string, holding?: { yes: number; no: number }) => {
      const market = world.markets.find((m) => m.id === marketId && m.status === "open");
      if (!market) return { ok: false as const, reason: "closed" as const };
      return sellTip(llm, { world, state: minds, residentId, market, price, odds: livePrice(marketId), holding });
    },
    /** Once an answer is paid for, it becomes part of the town and of the resident's memory. */
    recordPaidAnswer: ({ note, ...answer }: { residentId: string; questionId: string; commitment: string; marketId?: string; note: string }) =>
      exclusive(async () => {
        const result = recordPaidAnswer(world, answer);
        const heard = observe(minds, result.world, result.events);
        await commit(result.world, remember(heard, answer.residentId, result.world.clock, note), result.events);
        return result.events;
      }),
    /** Asks the broker what to do on a market's Hedera pool. Changes nothing yet. */
    considerTrade: async (input: Omit<TradeRequest, "world" | "state" | "news">) => {
      const news = (await recentEvents(db, NEWSWORTHY, NEWS_ITEMS)).map((event) => newsLine(world, event));
      return decideTrade(llm, { ...input, world, state: minds, news });
    },
    recordDefiDecision: (decision: Parameters<typeof recordDefiDecision>[1]) =>
      exclusive(async () => {
        const result = recordDefiDecision(world, decision);
        await commit(result.world, observe(minds, result.world, result.events), result.events);
        onNews?.(result.events);
        return result.events;
      }),
    /** A refund for a tip that missed, once the money has moved. */
    recordTipRefund: (refund: Parameters<typeof recordTipRefund>[1]) =>
      exclusive(async () => {
        const result = recordTipRefund(world, refund);
        await commit(result.world, observe(minds, result.world, result.events), result.events);
        onNews?.(result.events);
        return result.events;
      }),
    /** A trade the market's pool confirmed. Everyone may hear of it. */
    recordTrade: (trade: Trade) =>
      exclusive(async () => {
        const result = recordTrade(world, trade);
        await commit(result.world, observe(minds, result.world, result.events), result.events);
        onNews?.(result.events);
        return result.events;
      }),
    /** A visitor's bet the pool confirmed. The market's subjects hear of it. */
    recordVisitorTrade: (trade: VisitorTrade) =>
      exclusive(async () => {
        const result = recordVisitorTrade(world, trade);
        await commit(result.world, observe(minds, result.world, result.events), result.events);
        onNews?.(result.events);
        return result.events;
      }),
    /** What each resident's public records are made of. */
    async facts(): Promise<TownFacts[]> {
      const revealed = await revealedAnswers(db);
      const tips = await tipRecords(db);
      const now = prices();
      return world.residents.map(({ persona, money }) => ({
        residentId: persona.id,
        money,
        markets: structuredClone(world.markets),
        prices: now,
        rival: persona.relationships.some(
          (r) => r.status !== "rivals" && relationshipOf(world, persona.id, r.residentId) === "rivals",
        ),
        businessOpen: world.businesses.some((b) => b.ownerId === persona.id && b.open),
        answers: revealed.filter((r) => r.residentId === persona.id).map((r) => r.mode),
        tips: tips[persona.id],
      }));
    },
    /** Something one resident learned off the record. */
    remember: (residentId: string, note: string) =>
      exclusive(() => commit(world, remember(minds, residentId, world.clock, note), [])),
    /** Resolves once no model call is in flight. */
    idle: async () => {
      await Promise.all([thinking, printing]);
    },
    view: () => publicView(world),
    status: () => ({
      clock: world.clock,
      turns: structuredClone(turns),
      refused,
      llm: llm.status(),
      requestsToday: Object.fromEntries(Object.entries(budget.snapshot()).map(([m, uses]) => [m, uses.length])),
    }),
  };
}
export type Town = Awaited<ReturnType<typeof openTown>>;
