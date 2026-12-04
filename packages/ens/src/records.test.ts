import type { Market } from "@oddsville/shared";
import { describe, expect, it } from "vitest";
import { changedKeys, deriveRecords, readOddsRecord, type TownFacts } from "./records";

const market = (patch: Partial<Market> = {}): Market => ({
  id: "m-1",
  condition: { kind: "business_open", residentId: "mara", day: 3 },
  question: "Will Mara's bakery open by the end of Day 3?",
  headline: "h",
  subjects: ["mara", "dev"],
  openingProbability: 0.7,
  closeDay: 3,
  status: "open",
  ...patch,
});

const calm: TownFacts = { residentId: "mara", money: 120, markets: [], rival: false, businessOpen: false, answers: [] };

describe("deriveRecords", () => {
  it("publishes the tip record as JSON, zero until a tip is sold", () => {
    expect(deriveRecords(calm)["oddsville.tips"]).toBe('{"sold":0,"right":0,"wrong":0,"refunded":0}');
    expect(JSON.parse(deriveRecords({ ...calm, tips: { sold: 3, right: 1, wrong: 1, refunded: 1 } })["oddsville.tips"])).toEqual({ sold: 3, right: 1, wrong: 1, refunded: 1 });
  });

  it("lists the open markets about the resident with their odds", () => {
    const records = deriveRecords({ ...calm, markets: [market(), market({ id: "m-2", subjects: ["dev"] }), market({ id: "m-3", status: "resolved", outcome: "no" })] });
    expect(JSON.parse(records["oddsville.odds"])).toEqual([
      { id: "m-1", q: "Will Mara's bakery open by the end of Day 3?", yes: 0.7, closes: 3 },
    ]);
    expect(records["oddsville.wealth"]).toBe("120");
  });

  it.each<[string, Partial<TownFacts>, string]>([
    ["nothing is happening", {}, "content"],
    ["money runs short", { money: 5 }, "worried about money"],
    ["people bet against them", { markets: [market({ openingProbability: 0.2 })] }, "under doubt"],
    ["a partnership soured", { rival: true }, "bitter"],
    ["their shop is open", { businessOpen: true }, "proud"],
    ["people are betting on them", { markets: [market()] }, "watched"],
  ])("sets the mood when %s", (_name, facts, mood) => {
    expect(deriveRecords({ ...calm, ...facts })["oddsville.mood"]).toBe(mood);
  });

  it("scores honesty only from answers that have been revealed", () => {
    expect(deriveRecords(calm)["oddsville.honesty"]).toBe("unproven");
    const records = deriveRecords({ ...calm, answers: ["truth", "lie", "lie", "refuse"] });
    expect(records["oddsville.honesty"]).toBe("1 true, 2 false, 1 refused");
  });
});

describe("changedKeys", () => {
  const base = deriveRecords({ ...calm, markets: [market()] });
  const after = (patch: Partial<TownFacts>) => changedKeys(base, deriveRecords({ ...calm, markets: [market()], ...patch }));

  it("writes everything the first time", () => {
    expect(changedKeys({}, base).sort()).toEqual(["oddsville.honesty", "oddsville.mood", "oddsville.odds", "oddsville.tips", "oddsville.wealth"]);
  });

  it("ignores small moves", () => {
    expect(after({ money: 134, markets: [market({ openingProbability: 0.73 })] })).toEqual([]);
  });

  it.each<[string, Partial<TownFacts>, string[]]>([
    ["money moves by 25", { money: 145 }, ["oddsville.wealth"]],
    ["odds move by 5 points", { markets: [market({ openingProbability: 0.65 })] }, ["oddsville.odds"]],
    ["a market opens", { markets: [market(), market({ id: "m-9" })] }, ["oddsville.odds"]],
    ["a lie is revealed", { answers: ["lie"] }, ["oddsville.honesty"]],
  ])("writes when %s", (_name, patch, keys) => {
    expect(after(patch)).toEqual(keys);
  });

  it("copes with a record someone else wrote badly", () => {
    expect(changedKeys({ ...base, "oddsville.odds": "not json", "oddsville.wealth": "lots" }, base).sort()).toEqual(["oddsville.odds", "oddsville.wealth"]);
  });
});

describe("readOddsRecord", () => {
  it("gives the odds by market id", () => {
    expect(readOddsRecord(deriveRecords({ ...calm, markets: [market()] })["oddsville.odds"])).toEqual({ "m-1": 0.7 });
  });

  it.each([null, "", "oops", '[{"id":"m-1","yes":7}]'])("reads nothing from %j", (raw) => {
    expect(readOddsRecord(raw)).toEqual({});
  });
});
