import {
  AgentsState,
  answerQuestion,
  attend,
  createAgentsState,
  dueResidents,
  gazetteDue,
  marketCandidates,
  newsLine,
  NEWSWORTHY,
  observe,
  remember,
  townTurn,
  Usage,
  writeMarket,
  type Budget,
  type Llm,
} from "@oddsville/agents";
import { hasEvents, loadState, markRevealed, recentEvents, saveState, unrevealedReceipts, type Db } from "@oddsville/db";
import {
  createWorld,
  findResident,
  openMarket,
  recordPaidAnswer,
  recordReveals,
  tick,
  World,
  type Decisions,
  type Scenario,
  type ScriptedAnswer,
  type WorldConfig,
} from "@oddsville/engine";
import { recordEvents } from "@oddsville/hedera";
import type { WorldEvent } from "@oddsville/shared";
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
  /** Events that happen between ticks, such as a new market. */
  onNews?: (events: WorldEvent[]) => void;
  log?: (message: string) => void;
};

async function restore(db: Db, config: WorldConfig): Promise<z.infer<typeof Saved>> {
  const stored = await loadState(db, KEY);
  if (stored !== undefined) return Saved.parse(stored);
  if (await hasEvents(db)) {
    throw new Error("this database already holds a town's events but no saved town; use a fresh database");
  }
  const world = createWorld(config);
  return { world, minds: createAgentsState(world), usage: {} };
}

/**
 * The running town. A step is one tick, saved together with its events or not at all.
 * Model calls run alongside and their decisions join a later tick, so a step never waits.
 */
export async function openTown({ db, config, brain, gazette, onNews, log = () => {} }: Options) {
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

  function think(ids: string[]) {
    thinking = townTurn(llm, world, minds, ids)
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
   * shorter market cannot give away what people are still betting on.
   */
  async function reckon(after: World, events: WorldEvent[]) {
    const subjects = events.flatMap((event) =>
      event.type === "market_resolved" ? (after.markets.find((m) => m.id === event.marketId)?.subjects ?? []) : [],
    );
    const sealed = (await unrevealedReceipts(db, [...new Set(subjects)])).filter(
      (receipt) =>
        !after.markets.some(
          (m) => m.status === "open" && m.subjects.includes(receipt.residentId) && (m.openedDay ?? 0) <= receipt.askedDay,
        ),
    );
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
    return { world: opened.world, events: [...events, ...opened.events], revealed: sealed.map((r) => r.questionId) };
  }

  /** One Gazette edition: at most one new market. The first is the scenario's, at its odds. */
  async function print(scenario: Scenario) {
    const seeded = world.markets.length === 0 ? scenario.openingMarket : undefined;
    const offered = marketCandidates(world);
    const candidates = seeded
      ? offered.filter((c) => c.condition.kind === "business_open" && c.condition.residentId === seeded.residentId)
      : offered;
    const [first] = candidates;
    if (!first) return;
    const news = (await recentEvents(db, NEWSWORTHY, NEWS_ITEMS)).map((event) => newsLine(world, event));
    const written = await writeMarket(llm, { world, candidates, news });
    const market = written.ok
      ? written
      : seeded && { template: first, headline: seeded.headline, openingProbability: seeded.openingProbability };
    if (!market) {
      log("the Gazette had nothing to print");
      return;
    }
    const { template, headline } = market;
    const openingProbability = seeded?.openingProbability ?? market.openingProbability;
    await exclusive(async () => {
      const result = openMarket(world, { ...template, headline, openingProbability });
      await commit(result.world, observe(minds, result.world, result.events), result.events);
      log(`the Gazette opened a market: ${template.question} (${Math.round(openingProbability * 100)}% yes)`);
      onNews?.(result.events);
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
      await commit(after.world, attend(heard, due), after.events, (tx) => markRevealed(tx, after.revealed));
      refused += result.rejected.length;
      // Trades need the chain; until markets trade there, they are only noted.
      for (const effect of result.effects) log(`ignored ${effect.type} by ${effect.residentId}`);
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
    has: (residentId: string) => findResident(world, residentId) !== undefined,
    /** Asks a resident how they will answer a paid question. Changes nothing yet. */
    consider: (residentId: string, question: string, price: string, script?: ScriptedAnswer) =>
      answerQuestion(llm, { world, state: minds, residentId, question, price, script }),
    /** Once an answer is paid for, it becomes part of the town and of the resident's memory. */
    recordPaidAnswer: ({ note, ...answer }: { residentId: string; questionId: string; commitment: string; note: string }) =>
      exclusive(async () => {
        const result = recordPaidAnswer(world, answer);
        const heard = observe(minds, result.world, result.events);
        await commit(result.world, remember(heard, answer.residentId, result.world.clock, note), result.events);
        return result.events;
      }),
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
