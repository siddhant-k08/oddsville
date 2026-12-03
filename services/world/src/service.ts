import { pendingCount, recentConfirmed, type Db } from "@oddsville/db";
import type { WorldConfig } from "@oddsville/engine";
import { createDrainer, type Submit, type TopicIds } from "@oddsville/hedera";
import { createLoop } from "./loop";
import { startServer } from "./server";
import { openTown, type Brain } from "./town";
import { groupLog } from "./view";

const LOG_ROWS = 100;
const GRACE_MS = 2000;

type Options = {
  db: Db;
  config: WorldConfig;
  brain: Brain;
  submit: Submit;
  topics: TopicIds;
  port: number;
  tickMs: number;
  drainMs?: number;
  log: (message: string) => void;
};

const describeError = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The one always-on process: the tick loop, the HCS queue and the public server. */
export async function startService(options: Options) {
  const { db, config, brain, submit, topics, port, tickMs, drainMs = 3000, log } = options;
  const town = await openTown({ db, config, brain, log });
  const drain = createDrainer({ db, submit, topics, onError: (m) => log(`hcs: ${m}`) });

  const startedAt = Date.now();
  const stats = { ticks: 0, tickErrors: 0, lastTickAt: startedAt, hcs: { sent: 0, failures: 0 } };
  // The clock slows down when the day's model quota is nearly spent.
  const interval = () => tickMs * town.status().llm.slowdown;
  const view = () => ({ ...town.view(), tickMs: interval() });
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

  const server = await startServer({ port, health, snapshot: async () => ({ ...view(), log: await readLog() }) });

  const ticker = createLoop({
    delayMs: interval,
    run: async () => {
      const { events, rejected } = await town.step();
      stats.ticks++;
      stats.lastTickAt = Date.now();
      server.broadcast({ type: "tick", view: view(), events });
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
      await Promise.all([ticker.stop(), sender.stop()]);
      await server.close();
      // A slow model is not worth waiting for: its residents will think again after a restart.
      await Promise.race([town.idle(), new Promise((done) => setTimeout(done, GRACE_MS).unref())]);
    },
  };
}
export type Service = Awaited<ReturnType<typeof startService>>;
