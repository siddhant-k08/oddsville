import {
  AgentsState,
  attend,
  createAgentsState,
  dueResidents,
  observe,
  townTurn,
  Usage,
  type Budget,
  type Llm,
} from "@oddsville/agents";
import { hasEvents, loadState, saveState, type Db } from "@oddsville/db";
import { createWorld, tick, World, type Decisions, type WorldConfig } from "@oddsville/engine";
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

  return {
    async step() {
      const decisions = pending;
      pending = {};
      try {
        const result = tick(world, decisions);
        const heard = observe(minds, result.world, result.events);
        const due = thinking || llm.status().exhausted ? [] : dueResidents(result.world, heard);
        const nextMinds = attend(heard, due);
        await db.transaction(async (tx) => {
          await recordEvents(tx, result.events);
          await saveState(tx, KEY, { world: result.world, minds: nextMinds, usage: budget.snapshot() });
        });
        world = result.world;
        minds = nextMinds;
        refused += result.rejected.length;
        // Trades need the chain; until markets trade there, they are only noted.
        for (const effect of result.effects) log(`ignored ${effect.type} by ${effect.residentId}`);
        if (due.length > 0) think(due);
        return { events: result.events, rejected: result.rejected };
      } catch (error) {
        pending = { ...decisions, ...pending };
        throw error;
      }
    },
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
