import { insertEvents, readEvents } from "@oddsville/db";
import { createScratchDb, type ScratchDb } from "@oddsville/db/testing";
import { createWorld, heroScenario, simulateOdds, type Effect } from "@oddsville/engine";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { everyone, fakeBrain } from "./testing/fake";
import { openTown, type Town } from "./town";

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

const hero = heroScenario();
const { scenario } = hero;
/** Without chance trips, so each test knows what the town will do; trips are tested in the engine. */
const config = { ...hero.config, drivers: hero.config.drivers?.filter((d) => d.kind !== "trips") };
const open = (fake = fakeBrain()) => openTown({ db: scratch.db, config, brain: fake.brain });
const TO_SEVEN = 6; // ticks from 06:00 to 07:00, when the first resident wakes

async function steps(town: Town, count: number) {
  for (let i = 0; i < count; i++) {
    await town.step();
    await town.idle();
  }
}

describe("town", () => {
  it("logs each tick's events and queues them for Hedera", async () => {
    const town = await open();
    await steps(town, TO_SEVEN);
    expect(town.view().clock).toMatchObject({ day: 1, minute: 420 });
    expect((await readEvents(scratch.db)).map((s) => s.event.type)).toContain("resident_moved");
  });

  it("carries on after a restart", async () => {
    const first = await open();
    await steps(first, 20);
    const second = await open();
    expect(second.view()).toEqual(first.view());
    await steps(second, 20);
    const ids = (await readEvents(scratch.db)).map((s) => s.event.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(second.view().clock.tick).toBe(40);
  });

  it("refuses to start a new town over an old log", async () => {
    await insertEvents(scratch.db, [{ id: "e-1", tick: 1, day: 1, minute: 370, type: "rent_paid", residentId: "mara", amount: 1 }]);
    await expect(open()).rejects.toThrow(/already/);
  });

  it("applies what a resident decided on the next tick", async () => {
    const town = await open(fakeBrain(everyone({ type: "move", to: "square" })));
    await steps(town, TO_SEVEN);
    const { events } = await town.step();
    expect(events).toContainEqual(expect.objectContaining({ type: "resident_moved", residentId: "priya", to: "square" }));
    await town.idle();
  });

  it("keeps ticking while a model is slow, with one call in flight", async () => {
    let release = () => {};
    const stuck = new Promise<string>((done) => (release = () => done('{"actions":[]}')));
    const fake = fakeBrain(() => stuck);
    const town = await open(fake);
    for (let i = 0; i < 30; i++) await town.step();
    expect(town.view().clock.tick).toBe(30);
    expect(fake.provider.requests).toHaveLength(1);
    release();
    await town.idle();
    expect(town.status().turns).toMatchObject({ ok: 1, failed: 0 });
  });

  it("counts failed turns and lets routines carry the town", async () => {
    const town = await open(fakeBrain(() => "nonsense"));
    await steps(town, 30);
    expect(town.status().turns.failed).toBeGreaterThan(0);
    expect((await readEvents(scratch.db)).length).toBeGreaterThan(0);
  });

  it("stops asking once the day's budget is gone, even after a restart", async () => {
    const fake = fakeBrain(undefined, 1);
    await steps(await open(fake), 30);
    await steps(await open(fake), 6);
    expect(fake.provider.requests).toHaveLength(1);
  });

  it("announces a fresh town's season first, once", async () => {
    await open();
    await open();
    const all = (await readEvents(scratch.db)).map((s) => s.event);
    expect(all.filter((e) => e.type === "season_started")).toEqual([expect.objectContaining({ id: "e-1", season: 2, scenario: "hero-bakery" })]);
  });

  it("changes nothing when a tick cannot be saved", async () => {
    const town = await open();
    // e-1 is the season's opening message; the town's next event would take e-2.
    await insertEvents(scratch.db, [{ id: "e-2", tick: 0, day: 1, minute: 360, type: "rent_paid", residentId: "mara", amount: 1 }]);
    await steps(town, TO_SEVEN - 1);
    const before = town.view();
    await expect(town.step()).rejects.toThrow();
    expect(town.view()).toEqual(before);
    await scratch.db.execute(sql`delete from events where id = 'e-2'`);
    await town.step();
    expect(town.view().clock.minute).toBe(420);
  });

  it("opens a visitor's market at the town's simulated odds with the Gazette's headline, and refuses sure things", async () => {
    const by = { name: "Sid", address: `0x${"a".repeat(40)}`, at: new Date(0).toISOString() };
    const writes = fakeBrain(({ system }) => (system.includes("Gazette") ? '{"pick":0,"headline":"Will Dev skip town?"}' : '{"actions":[]}'));
    const town = await open(writes);
    expect(await town.suggest({ kind: "resident_location", residentId: "mara", location: "city", closeDay: 3 }, by)).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/simulation gives this 0% yes/),
    });
    const devCity = { kind: "resident_location", residentId: "dev", location: "city" } as const;
    const odds = Math.round(simulateOdds(createWorld(config), devCity, 3) * 100) / 100;
    const opened = await town.suggest({ ...devCity, closeDay: 3 }, by);
    expect(opened).toMatchObject({
      ok: true,
      market: { question: "Will Dev be in the city at the end of Day 3?", headline: "Will Dev skip town?", openingProbability: odds, suggestedBy: by },
    });
    expect(odds).toBeGreaterThanOrEqual(0.15);
    expect((await readEvents(scratch.db)).map((s) => s.event)).toContainEqual(
      expect.objectContaining({ type: "market_opened", market: expect.objectContaining({ suggestedBy: by }) }),
    );
    expect(await town.suggest({ ...devCity, closeDay: 2 }, by)).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/already an open market/),
    });

    await scratch.reset();
    const silent = await open(fakeBrain(() => "not json"));
    const plain = await silent.suggest({ kind: "business_open", residentId: "mara", closeDay: 3 }, by);
    expect(plain).toMatchObject({ ok: true, market: { headline: expect.stringMatching(/^A visitor asks/) } });
  });

  it("moves a visitor's newcomer in, one per visitor, and lets them think soon", async () => {
    const by = { name: "Sid", address: `0x${"a".repeat(40)}` };
    const fake = fakeBrain(({ system }) =>
      system.includes("characters for Oddsville") ? '{"traits":["warm"],"goals":["Win a bet"],"secret":"Owes money."}' : '{"actions":[]}',
    );
    const town = await open(fake);
    const request = { name: "ada", job: "barista", personality: "Quiet and watchful", look: "character-male-a" } as const;
    expect(await town.moveIn({ ...request, name: "x1" }, by)).toMatchObject({ ok: false, reason: expect.stringMatching(/letters/) });
    expect(await town.moveIn(request, by)).toEqual({ ok: true, residentId: "ada", written: true });
    expect(town.view().residents.at(-1)).toMatchObject({ id: "ada", name: "Ada", job: "Barista", look: "character-male-a", by: "Sid" });
    expect(JSON.stringify(town.view())).not.toContain("Owes money");
    expect((await readEvents(scratch.db)).map((s) => s.event)).toContainEqual(expect.objectContaining({ type: "resident_arrived", residentId: "ada", by: "Sid" }));
    expect(await town.moveIn({ ...request, name: "Bo" }, by)).toMatchObject({ ok: false, reason: expect.stringMatching(/already brought Ada/) });

    // The newcomer sleeps until 08:00 like everyone, thinks in the first turn after, and survives a restart.
    await steps(town, TO_SEVEN + 7);
    expect(fake.provider.requests.some((r) => r.prompt.includes("## ada: Ada, Barista"))).toBe(true);
    const again = await open(fake);
    expect(again.view().residents.map((r) => r.id)).toContain("ada");
  });

  it("keeps a whisper private to the newcomer and has them think about it", async () => {
    const by = { name: "Sid", address: `0x${"a".repeat(40)}` };
    const fake = fakeBrain();
    const town = await open(fake);
    expect(await town.whisper(by.address, "Bet on the bakery")).toMatchObject({ ok: false });
    await town.moveIn({ name: "Ada", job: "barista", personality: "Quiet and watchful", look: "character-male-a" }, by);
    expect(await town.whisper(by.address, "Bet on the bakery")).toEqual({ ok: true, residentId: "ada" });
    await steps(town, TO_SEVEN + 7);
    const asked = fake.provider.requests.filter((r) => r.prompt.includes("Bet on the bakery"));
    expect(asked.length).toBeGreaterThan(0);
    // Nobody else hears it, and the public view and log never show it.
    expect(asked.every((r) => r.prompt.split("## ").filter((block) => block.includes("Bet on the bakery")).every((b) => b.startsWith("ada:")))).toBe(true);
    expect(JSON.stringify(town.view())).not.toContain("Bet on the bakery");
    expect(JSON.stringify((await readEvents(scratch.db)).map((s) => s.event))).not.toContain("Bet on the bakery");
  });

  it("shows nothing private", async () => {
    const view = JSON.stringify((await open()).view());
    for (const secret of ["miller", "secrets", "goals", "routine"]) expect(view).not.toContain(secret);
  });
});

describe("town and paid answers", () => {
  const paid = (n: number) => ({ residentId: "dev", questionId: `q-${n}`, commitment: "a".repeat(64), note: "You answered." });

  it("records an answer between ticks without ever reusing an event id", async () => {
    const town = await open();
    await steps(town, TO_SEVEN - 1);
    await Promise.all([town.step(), town.recordPaidAnswer(paid(1)), town.step(), town.recordPaidAnswer(paid(2))]);
    await town.idle();
    const events = (await readEvents(scratch.db)).map((s) => s.event);
    expect(events.filter((e) => e.type === "paid_answer")).toHaveLength(2);
    expect(new Set(events.map((e) => e.id)).size).toBe(events.length);
  });

  it("keeps the answer in the resident's memory across a restart", async () => {
    await (await open()).recordPaidAnswer(paid(1));
    const fake = fakeBrain(() => '{"mode":"truth","text":"Yes."}');
    const restarted = await open(fake);
    await restarted.consider("dev", "What did you say?", "0.10 USDC");
    expect(fake.provider.requests[0]?.prompt).toContain("You answered.");
  });
});

describe("town and ENS", () => {
  it("has residents think with the odds read from ENS", async () => {
    const fake = fakeBrain(() => '{"mode":"truth","text":"Yes."}');
    const town = await openTown({ db: scratch.db, config, brain: fake.brain, gazette: scenario, odds: () => ({ "m-1": 0.35 }) });
    for (let i = 0; i < 12; i++) {
      await town.step();
      await town.idle();
    }
    await town.consider("dev", "Well?", "0.10 USDC");
    expect(fake.provider.requests.at(-1)?.prompt).toContain("35% yes");
  });

  it("reports what a resident's records are made of", async () => {
    const town = await open();
    const facts = await town.facts();
    expect(facts).toHaveLength(6);
    expect(facts.find((f) => f.residentId === "mara")).toEqual({
      residentId: "mara",
      money: 90,
      markets: [],
      rival: false,
      businessOpen: false,
      answers: [],
      prices: {},
    });
    await town.step();
  });
});

describe("town and Uniswap", () => {
  it("hands trades to the pools, records confirmed ones, and reports pool prices", async () => {
    const decided: Effect[] = [];
    const fake = fakeBrain(everyone({ type: "trade", marketId: "m-1", side: "no", amount: 10 }));
    const town = await openTown({
      db: scratch.db,
      config,
      brain: fake.brain,
      gazette: scenario,
      prices: () => ({ "m-1": 0.62 }),
      onTrade: (effect) => decided.push(effect),
    });
    for (let i = 0; i < 24 && decided.length === 0; i++) {
      await town.step();
      await town.idle();
    }
    expect(decided[0]).toMatchObject({ type: "trade", marketId: "m-1", side: "no", amount: 10 });
    const events = await town.recordTrade({ residentId: "dev", marketId: "m-1", side: "no", amount: 10, priceAfter: 0.62, txRef: "0xabc" });
    expect(events).toMatchObject([{ type: "trade_executed", residentId: "dev", priceAfter: 0.62, txRef: "0xabc" }]);
    expect((await town.facts())[0]?.prices).toEqual({ "m-1": 0.62 });
  });
});
