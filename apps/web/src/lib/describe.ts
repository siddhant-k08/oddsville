import type { LogEntry, Market, WorldEvent } from "@oddsville/shared";
import { placeName } from "./map";

type Names = Record<string, string>;

const nameOf = (names: Names, id: string) => names[id] ?? id.charAt(0).toUpperCase() + id.slice(1);
const pad = (n: number) => String(n).padStart(2, "0");

export const timeOf = (minute: number) => `${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`;
export const clockLabel = ({ day, minute }: { day: number; minute: number }) => `Day ${day}, ${timeOf(minute)}`;

/** "1 day takes 2 hours", from the real length of a tick. */
export function dayLength(tickMs: number): string {
  const minutes = Math.round((tickMs * 144) / 60_000);
  if (minutes < 60) return `1 day takes ${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
  const hours = Math.round((minutes / 60) * 10) / 10;
  return `1 day takes ${hours} ${hours === 1 ? "hour" : "hours"}`;
}

export const percent = (p: number) => `${Math.round(p * 100)}%`;

/** Smallest units to a price people read, with at least two decimals: "0.10". */
export function formatAmount(units: string, decimals: number): string {
  const digits = units.replace(/^0+(?=\d)/, "").padStart(decimals + 1, "0");
  const whole = digits.slice(0, digits.length - decimals);
  const fraction = digits.slice(digits.length - decimals).replace(/0+$/, "").padEnd(2, "0");
  return `${whole}.${fraction}`;
}

const MODE: Record<string, string> = { truth: "true", lie: "a lie", refuse: "a refusal" };

/** One plain line for one event. */
export function describeEvent(event: WorldEvent, names: Names): string {
  const who = (id: string) => nameOf(names, id);
  switch (event.type) {
    case "resident_arrived":
      return `${event.name} the ${event.job.toLowerCase()} moved in, brought by ${event.by}`;
    case "resident_left":
      return `${event.name} left town for the city`;
    case "season_started":
      return `Season ${event.season} began: the town starts again at Day 1`;
    case "resident_set_off":
      return `${who(event.residentId)} set off for the city for good`;
    case "delivery_missed":
      return `No delivery at the ${placeName(event.location).toLowerCase()} today`;
    case "resident_moved":
      return `${who(event.residentId)} went to ${placeName(event.to)}`;
    case "resident_talked":
      return `${who(event.residentId)} talked to ${who(event.to)}`;
    case "resident_worked":
      return `${who(event.residentId)} worked at the ${placeName(event.location).toLowerCase()}`;
    case "item_bought":
      return `${who(event.residentId)} bought ${event.item}`;
    case "rent_paid":
      return `${who(event.residentId)} paid ${event.amount} coins rent`;
    case "business_status_changed":
      return `${who(event.residentId)} ${event.open ? "opened" : "closed"} their business`;
    case "relationship_changed":
      return `${who(event.a)} and ${who(event.b)} are now ${event.status}`;
    case "paid_answer":
      return event.marketId ? `Sealed tip from ${who(event.residentId)}` : `Answer receipt for a question to ${who(event.residentId)}`;
    case "defi_decision":
      return event.action === "hold"
        ? `${who(event.residentId)} held on Hedera: ${event.reason}`
        : `${who(event.residentId)} bought ${event.action === "buy_yes" ? "YES" : "NO"} for ${event.amount} ODD on Hedera: ${event.reason}`;
    case "tip_refunded":
      return `The buyer of ${who(event.residentId)}'s tip got their money back`;
    case "receipt_revealed":
      return `Reckoning: ${who(event.residentId)}'s answer was ${MODE[event.mode] ?? event.mode}`;
    case "market_opened":
      return `Gazette opened a market at ${percent(event.market.openingProbability)}`;
    case "market_closed":
      return event.cancelled ? "A visitor's market was called off" : "A market closed for trading";
    case "market_resolved":
      return `A market resolved ${event.outcome.toUpperCase()}`;
    case "trade_executed":
      return `${who(event.residentId)} bought ${event.side.toUpperCase()} on Uniswap, now ${percent(event.priceAfter)}`;
    case "visitor_traded":
      return `Visitor ${event.visitor} bet ${event.side.toUpperCase()}, now ${percent(event.priceAfter)}`;
  }
}

/** Which event speaks for a whole message: news first, routine last. */
const WEIGHT: Record<WorldEvent["type"], number> = {
  season_started: 0,
  receipt_revealed: 0,
  resident_arrived: 1,
  resident_left: 1,
  resident_set_off: 1,
  market_resolved: 1,
  market_opened: 2,
  paid_answer: 3,
  tip_refunded: 2,
  defi_decision: 6,
  market_closed: 4,
  business_status_changed: 5,
  relationship_changed: 6,
  delivery_missed: 6,
  trade_executed: 7,
  visitor_traded: 7,
  resident_talked: 8,
  resident_moved: 9,
  item_bought: 10,
  rent_paid: 11,
  resident_worked: 12,
};

export type LogLine = { key: string; time: string; text: string; url: string };

/** A message on the log, told by its most important event: "Hollis went to West Homes and 1 more". */
export function describeEntry(entry: LogEntry, names: Names): LogLine | undefined {
  const lead = [...entry.events].sort((a, b) => WEIGHT[a.type] - WEIGHT[b.type])[0];
  if (!lead) return undefined;
  const more = entry.events.length - 1;
  return {
    key: entry.consensusTimestamp,
    time: timeOf(lead.minute),
    text: `${describeEvent(lead, names)}${more > 0 ? ` and ${more} more` : ""}`,
    url: entry.url,
  };
}

export type Talk = { id: string; from: string; to: string; text: string; day: number; minute: number };

/** What a resident said or was told, newest first. */
export function overheard(talks: Talk[], residentId: string, limit = 3): Talk[] {
  return talks.filter((t) => t.from === residentId || t.to === residentId).slice(-limit).reverse();
}

export function talksIn(events: WorldEvent[]): Talk[] {
  return events.flatMap((e) =>
    e.type === "resident_talked" ? [{ id: e.id, from: e.residentId, to: e.to, text: e.text, day: e.day, minute: e.minute }] : [],
  );
}

/** Markets a resident appears in: open ones first, then settled ones. */
export function marketsAbout(markets: Market[], residentId: string): Market[] {
  const rank = { open: 0, closed: 1, resolved: 2 } as const;
  return markets.filter((m) => m.subjects.includes(residentId) && !m.cancelled).sort((a, b) => rank[a.status] - rank[b.status]);
}

/** What the board shows: open markets, then closed ones still waiting for their result, newest first. */
export function boardMarkets(markets: Market[]): Market[] {
  const open = markets.filter((m) => m.status === "open");
  const closed = markets.filter((m) => m.status === "closed" && !m.cancelled);
  return [...open.reverse(), ...closed.reverse()];
}

/** Settled and called-off markets, newest first. */
export function archivedMarkets(markets: Market[]): Market[] {
  return markets.filter((m) => m.status === "resolved" || m.cancelled).reverse();
}

/** The honesty record, short enough for one cell: "Unproven", "2 lies proven", "3 true". */
export function honestyLabel(record: string | undefined): string {
  if (!record) return "Unknown";
  const match = /^(\d+) true, (\d+) false, (\d+) refused$/.exec(record);
  if (!match) return record.charAt(0).toUpperCase() + record.slice(1);
  const [truths, lies, refusals] = match.slice(1).map(Number) as [number, number, number];
  if (lies > 0) return `${lies} ${lies === 1 ? "lie" : "lies"} proven`;
  if (truths > 0) return `${truths} true`;
  return `${refusals} refused`;
}

export const capitalise = (text: string | undefined, fallback: string) =>
  text ? text.charAt(0).toUpperCase() + text.slice(1) : fallback;
