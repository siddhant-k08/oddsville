import { describe, expect, it } from "vitest";
import { standings } from "./board";

const units = (n: number) => BigInt(Math.round(n * 1e6)) * 10n ** 12n;
const amounts = (entries: Record<string, Record<string, number>>) =>
  new Map(Object.entries(entries).map(([owner, assets]) => [owner, new Map(Object.entries(assets).map(([a, n]) => [a, units(n)]))]));

describe("standings", () => {
  const players = [
    { address: "0xAA", name: "Mara", kind: "resident" as const },
    { address: "0xbb", name: "Guest bbbb", kind: "visitor" as const },
    { address: "0xcc", name: "Idle", kind: "visitor" as const },
  ];

  it("counts only what trading made, valuing YES at the pool price", () => {
    const held = amounts({ "0xaa": { odd: 290, "m-1": 64 }, "0xbb": { odd: 90, "m-1": 13.5 }, "0xcc": { odd: 100 } });
    const given = amounts({ "0xaa": { odd: 300, "m-1": 50 }, "0xbb": { odd: 100 }, "0xcc": { odd: 100 } });
    const rows = standings(players, held, given, { "m-1": 0.8 });
    expect(rows.map((r) => [r.name, r.profit, r.rank])).toEqual([
      ["Mara", 1.2, 1],
      ["Guest bbbb", 0.8, 2],
      ["Idle", 0, 3],
    ]);
    expect(rows[1]?.dollars).toBe(90);
  });

  it("values YES at 1 or 0 once the market resolved", () => {
    const held = amounts({ "0xbb": { odd: 90, "m-1": 13.5 } });
    const given = amounts({ "0xbb": { odd: 100 } });
    expect(standings(players.slice(1, 2), held, given, { "m-1": 1 })[0]?.profit).toBe(3.5);
    expect(standings(players.slice(1, 2), held, given, { "m-1": 0 })[0]?.profit).toBe(-10);
  });

  it("values NO at one minus the YES value", () => {
    const held = amounts({ "0xbb": { odd: 94, "m-1:no": 20 } });
    const given = amounts({ "0xbb": { odd: 100 } });
    expect(standings(players.slice(1, 2), held, given, { "m-1": 0.7 })[0]?.profit).toBe(0);
    expect(standings(players.slice(1, 2), held, given, { "m-1": 0 })[0]?.profit).toBe(14);
    expect(standings(players.slice(1, 2), held, given, { "m-1": 0.5 })[0]?.profit).toBe(4);
  });
});
