import type { Market, WorldEvent } from "@oddsville/shared";
import { describe, expect, it } from "vitest";
import {
  archivedMarkets,
  boardMarkets,
  clockLabel,
  dayLength,
  describeEntry,
  describeEvent,
  formatAmount,
  honestyLabel,
  marketsAbout,
  overheard,
  talksIn,
} from "./describe";

const names = { dev: "Dev", hollis: "Hollis", mara: "Mara" };
const at = { tick: 1, day: 1, minute: 1320 };
const moved = (id: string, residentId: string): WorldEvent => ({ id, ...at, type: "resident_moved", residentId, from: "bakery", to: "west_homes" });
const talk = (id: string, residentId: string, to: string, minute: number): WorldEvent => ({
  id,
  ...at,
  minute,
  type: "resident_talked",
  residentId,
  to,
  location: "bakery",
  text: `line ${id}`,
});
const market = (id: string, status: Market["status"], subjects = ["mara"]): Market => ({
  id,
  status,
  subjects,
  question: "Will Mara's bakery open by Day 3?",
  headline: "Bakery watch",
  closeDay: 3,
  openingProbability: 0.7,
  condition: { kind: "business_open", residentId: "mara", day: 3 },
  ...(status === "resolved" ? { outcome: "yes" as const } : {}),
});

describe("clock and prices", () => {
  it("reads the clock as people say it", () => {
    expect(clockLabel({ day: 2, minute: 580 })).toBe("Day 2, 09:40");
    expect(dayLength(50_000)).toBe("1 day takes 2 hours");
    expect(dayLength(400)).toBe("1 day takes 1 minute");
  });

  it("shows prices with at least two decimals", () => {
    expect(formatAmount("100000", 6)).toBe("0.10");
    expect(formatAmount("150000", 6)).toBe("0.15");
    expect(formatAmount("123456", 6)).toBe("0.123456");
    expect(formatAmount("2000000", 6)).toBe("2.00");
    expect(formatAmount("10000000", 8)).toBe("0.10");
  });
});

describe("the log", () => {
  it("tells a message by its most important event and counts the rest", () => {
    const entry = { consensusTimestamp: "1.2", url: "https://hashscan.io/testnet/transaction/1.2", events: [moved("a", "hollis"), moved("b", "dev")] };
    expect(describeEntry(entry, names)).toEqual({ key: "1.2", time: "22:00", text: "Hollis went to West Homes and 1 more", url: entry.url });
    const news: WorldEvent = { id: "c", ...at, type: "market_opened", market: market("m-1", "open") };
    expect(describeEntry({ ...entry, events: [moved("a", "hollis"), news] }, names)?.text).toBe("Gazette opened a market at 70% and 1 more");
    expect(describeEntry({ ...entry, events: [] }, names)).toBeUndefined();
  });

  it("says what a reveal proved", () => {
    const reveal: WorldEvent = {
      id: "r",
      ...at,
      type: "receipt_revealed",
      questionId: "q-1",
      residentId: "dev",
      mode: "lie",
      answer: "No.",
      salt: "a".repeat(32),
      commitment: "b".repeat(64),
    };
    expect(describeEvent(reveal, names)).toBe("Reckoning: Dev's answer was a lie");
  });

  it("says where a trade left the odds", () => {
    const trade: WorldEvent = { id: "t", ...at, type: "trade_executed", residentId: "dev", marketId: "m-1", side: "no", amount: 20, priceAfter: 0.682 };
    expect(describeEvent(trade, names)).toBe("Dev bought NO on Uniswap, now 68%");
  });

  it("tells a visitor's bet apart from a resident's", () => {
    const bet: WorldEvent = { id: "v", ...at, type: "visitor_traded", visitor: "Sid", address: `0x${"ab".repeat(20)}`, marketId: "m-1", side: "yes", amount: 5, priceAfter: 0.74, txRef: "0x1" };
    expect(describeEvent(bet, names)).toBe("Visitor Sid bet YES, now 74%");
  });

  it("names residents it does not know by their id", () => {
    expect(describeEvent(moved("a", "wren"), names)).toBe("Wren went to West Homes");
  });
});

describe("a resident's panel", () => {
  it("keeps the last things a resident said or heard, newest first", () => {
    const talks = talksIn([talk("1", "mara", "dev", 10), moved("x", "dev"), talk("2", "juno", "priya", 20), talk("3", "dev", "priya", 30)]);
    expect(overheard(talks, "dev").map((t) => t.id)).toEqual(["3", "1"]);
    expect(overheard(talks, "dev", 1).map((t) => t.id)).toEqual(["3"]);
  });

  it("lists the markets about a resident, open ones first", () => {
    const markets = [market("m-1", "resolved"), market("m-2", "open"), market("m-3", "open", ["dev"])];
    expect(marketsAbout(markets, "mara").map((m) => m.id)).toEqual(["m-2", "m-1"]);
  });

  it("keeps unsettled markets on the board and files resolved ones in the archive, newest first", () => {
    const markets = [market("m-1", "resolved"), market("m-2", "open"), market("m-3", "resolved"), market("m-4", "closed"), market("m-5", "open")];
    expect(boardMarkets(markets).map((m) => m.id)).toEqual(["m-5", "m-2", "m-4"]);
    expect(archivedMarkets(markets).map((m) => m.id)).toEqual(["m-3", "m-1"]);
  });
});

describe("honestyLabel", () => {
  it("fits the honesty record into one short cell", () => {
    expect(honestyLabel(undefined)).toBe("Unknown");
    expect(honestyLabel("unproven")).toBe("Unproven");
    expect(honestyLabel("1 true, 2 false, 0 refused")).toBe("2 lies proven");
    expect(honestyLabel("1 true, 1 false, 0 refused")).toBe("1 lie proven");
    expect(honestyLabel("3 true, 0 false, 1 refused")).toBe("3 true");
    expect(honestyLabel("0 true, 0 false, 2 refused")).toBe("2 refused");
  });
});
