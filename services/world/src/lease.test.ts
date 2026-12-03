import { createScratchDb, type ScratchDb } from "@oddsville/db/testing";
import { acquireLease } from "@oddsville/db";
import { createServer } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { becomeLeader } from "./lease";

let scratch: ScratchDb;
beforeAll(async () => {
  scratch = await createScratchDb();
});
afterAll(async () => {
  await scratch.drop();
});
beforeEach(async () => {
  await scratch.reset();
});

const freePort = () =>
  new Promise<number>((done) => {
    const probe = createServer().listen(0, () => {
      const address = probe.address();
      probe.close(() => done(typeof address === "object" && address ? address.port : 0));
    });
  });

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

describe("becomeLeader", () => {
  const options = (holder: string, port: number, onLost = () => {}) => ({
    db: scratch.db,
    holder,
    port,
    ttlMs: 300,
    onLost,
    log: () => {},
  });

  it("keeps a second instance waiting, and healthy, until the first lets go", async () => {
    const port = await freePort();
    const first = await becomeLeader(options("old", await freePort()));
    let led = false;
    const second = becomeLeader(options("new", port)).then((lease) => {
      led = true;
      return lease;
    });
    await pause(500); // longer than the lease, which the first keeps renewing
    expect(led).toBe(false);
    const health = await fetch(`http://127.0.0.1:${port}/health`);
    expect(await health.json()).toEqual({ ok: true, standby: true });
    await first.release();
    const lease = await second;
    // The waiting server has given the port back.
    await expect(fetch(`http://127.0.0.1:${port}/health`)).rejects.toThrow();
    await lease.release();
  });

  it("says when someone else has taken over", async () => {
    let lost = false;
    const lease = await becomeLeader(options("a", await freePort(), () => (lost = true)));
    await scratch.db.execute("update leases set holder = 'b', expires_at = now() + interval '1 minute'");
    await pause(300);
    expect(lost).toBe(true);
    await lease.release();
    expect(await acquireLease(scratch.db, "town", "c", 1000)).toBe(false);
  });
});
