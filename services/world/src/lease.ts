import { acquireLease, releaseLease, type Db } from "@oddsville/db";
import { startServer } from "./server";

const NAME = "town";

type Options = {
  db: Db;
  holder: string;
  port: number;
  ttlMs?: number;
  /** Called if another instance takes over. This one must then stop writing. */
  onLost: () => void;
  log: (message: string) => void;
};

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/**
 * Resolves once this instance may run the town. A deploy starts the new instance while the old
 * one still runs; until the old one lets go, the new one only answers health checks, so the
 * host will go on to stop the old one.
 */
export async function becomeLeader({ db, holder, port, ttlMs = 30_000, onLost, log }: Options) {
  const take = () => acquireLease(db, NAME, holder, ttlMs);
  if (!(await take())) {
    log("another instance is running the town, waiting for it to stop");
    const standby = await startServer({
      port,
      health: async () => ({ ok: true, standby: true }),
      snapshot: () => Promise.reject(new Error("standing by")),
    });
    while (!(await take().catch(() => false))) await pause(ttlMs / 6);
    await standby.close();
  }

  const renewal = setInterval(() => {
    take().then(
      (held) => {
        if (held) return;
        clearInterval(renewal);
        onLost();
      },
      (error: unknown) => log(`could not renew the lease: ${error instanceof Error ? error.message : String(error)}`),
    );
  }, ttlMs / 3);

  return {
    async release() {
      clearInterval(renewal);
      await releaseLease(db, NAME, holder);
    },
  };
}
