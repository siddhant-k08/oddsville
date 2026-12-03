import {
  AgentsState,
  answerQuestion,
  attend,
  createAgentsState,
  dueResidents,
  observe,
  remember,
  townTurn,
  Usage,
  type Budget,
  type Llm,
} from "@oddsville/agents";
import { hasEvents, loadState, saveState, type Db } from "@oddsville/db";
import { createWorld, findResident, recordPaidAnswer, tick, World, type Decisions, type ScriptedAnswer, type WorldConfig } from "@oddsville/engine";
import { recordEvents } from "@oddsville/hedera";
import { z } from "zod";
import { publicView } from "./view";

const KEY = "town";
const Saved = z.object({ world: World, minds: AgentsState, usage: Usage });

/** Builds the model client around whatever quota today has already used. */
export type Brain = (usage: Usage) => { llm: Llm; budget: Budget };

type Options = { db: Db; config: WorldConfig; brain: Brain; log?: (message: string) => void };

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
export async function openTown({ db, config, brain, log = () => {} }: Options) {
  const saved = await restore(db, config);
  const { llm, budget } = brain(saved.usage);
  let { world, minds } = saved;
  let pending: Decisions = {};
  let thinking: Promise<void> | undefined;
  const turns = { ok: 0, failed: 0, byModel: {} as Record<string, number> };
  let refused = 0;
  let last: Promise<unknown> = Promise.resolve();

  /** Changes to the town run one after another, so two never build on the same state. */
  function exclusive<T>(work: () => Promise<T>): Promise<T> {
    const result = last.then(work);
    last = result.catch(() => {});
    return result;
  }

  async function commit(next: World, nextMinds: AgentsState, events: Parameters<typeof recordEvents>[1]) {
    await db.transaction(async (tx) => {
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

  async function step() {
    const decisions = pending;
    pending = {};
    try {
      const result = tick(world, decisions);
      const heard = observe(minds, result.world, result.events);
      const due = thinking || llm.status().exhausted ? [] : dueResidents(result.world, heard);
      await commit(result.world, attend(heard, due), result.events);
      refused += result.rejected.length;
      // Trades need the chain; until markets trade there, they are only noted.
      for (const effect of result.effects) log(`ignored ${effect.type} by ${effect.residentId}`);
      if (due.length > 0) think(due);
      return { events: result.events, rejected: result.rejected };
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
    /** Resolves once no model call is in flight. */
    idle: async () => thinking,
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
