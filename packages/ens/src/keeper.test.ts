import { describe, expect, it } from "vitest";
import { createKeeper, type RecordStore } from "./keeper";
import type { TownFacts } from "./records";

const facts = (residentId: string, money = 100): TownFacts => ({ residentId, money, markets: [], rival: false, businessOpen: false, answers: [] });

function fakeEns() {
  const chain = new Map<string, Record<string, string>>();
  const writes: { residentId: string; as: string; keys: string[] }[] = [];
  const state = { failing: false };
  const store: RecordStore = {
    async read(residentId) {
      return { ...(chain.get(residentId) ?? {}) };
    },
    async write(residentId, as, records) {
      if (state.failing) throw new Error("rpc down");
      writes.push({ residentId, as, keys: Object.keys(records).sort() });
      chain.set(residentId, { ...chain.get(residentId), ...records });
      return `0x${writes.length}`;
    },
  };
  return { store, chain, writes, state };
}

function setUp(town: TownFacts[], perHour = 6) {
  const ens = fakeEns();
  let time = 0;
  const proofs: string[] = [];
  const keeper = createKeeper({ store: ens.store, facts: async () => town, perHour, now: () => time, onWrite: async (_id, tx) => void proofs.push(tx), log: () => {} });
  return { keeper, ens, proofs, pass: (ms: number) => (time += ms) };
}

describe("record keeper", () => {
  it("has each resident write their own records, and the town write honesty and the tip record", async () => {
    const { keeper, ens, proofs } = setUp([facts("mara")]);
    await keeper.sync();
    expect(ens.writes).toEqual([
      { residentId: "mara", as: "resident", keys: ["oddsville.mood", "oddsville.odds", "oddsville.wealth"] },
      { residentId: "mara", as: "town", keys: ["oddsville.honesty", "oddsville.tips"] },
    ]);
    expect(proofs).toHaveLength(2);
  });

  it("writes nothing when nothing meaningful changed", async () => {
    const town = [facts("mara")];
    const { keeper, ens } = setUp(town);
    await keeper.sync();
    town[0] = facts("mara", 110);
    await keeper.sync();
    expect(ens.writes).toHaveLength(2);
    town[0] = facts("mara", 130);
    await keeper.sync();
    expect(ens.writes.at(-1)).toEqual({ residentId: "mara", as: "resident", keys: ["oddsville.wealth"] });
  });

  it("takes the chain as the truth after a restart", async () => {
    const town = [facts("mara")];
    const first = setUp(town);
    await first.keeper.sync();
    const restarted = createKeeper({ store: first.ens.store, facts: async () => town, perHour: 6, now: () => 0, log: () => {} });
    await restarted.sync();
    expect(first.ens.writes).toHaveLength(2);
  });

  it("holds each resident to a number of writes an hour", async () => {
    const town = [facts("mara", 0)];
    const { keeper, ens, pass } = setUp(town, 2);
    for (let money = 100; money <= 400; money += 100) {
      town[0] = facts("mara", money);
      await keeper.sync();
    }
    const own = () => ens.writes.filter((w) => w.as === "resident").length;
    expect(own()).toBe(2);
    pass(60 * 60 * 1000 + 1);
    await keeper.sync();
    expect(own()).toBe(3);
  });

  it("carries on with the others when one write fails, and tries again later", async () => {
    const { keeper, ens } = setUp([facts("mara"), facts("dev")]);
    ens.state.failing = true;
    await keeper.sync();
    ens.state.failing = false;
    await keeper.sync();
    expect(new Set(ens.writes.map((w) => w.residentId))).toEqual(new Set(["mara", "dev"]));
  });

  it("reads everyone's odds back through ENS", async () => {
    const { keeper, ens } = setUp([facts("mara"), facts("dev")]);
    ens.chain.set("dev", { "oddsville.odds": '[{"id":"m-2","q":"?","yes":0.35,"closes":2}]' });
    expect(await keeper.readOdds()).toEqual({ "m-2": 0.35 });
    expect(keeper.odds()).toEqual({ "m-2": 0.35 });
  });

  it("remembers every record it read, so a town that only reads can still show them", async () => {
    const { keeper, ens } = setUp([facts("dev")]);
    ens.chain.set("dev", { "oddsville.mood": "watched", "oddsville.honesty": "unproven" });
    expect(keeper.records("dev")).toEqual({});
    await keeper.readOdds();
    expect(keeper.records("dev")).toEqual({ "oddsville.mood": "watched", "oddsville.honesty": "unproven" });
  });
});
