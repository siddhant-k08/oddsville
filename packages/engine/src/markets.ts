import { Market, type MarketCondition, type MarketTemplate } from "@oddsville/shared";
import { emit, type Context } from "./context";
import { resolveCondition } from "./resolver";
import { pairKey, type World } from "./state";

/** The Gazette's own open markets, and visitors' on top. */
export const MAX_OPEN_MARKETS = 5;
export const MAX_VISITOR_MARKETS = 3;

/** Open markets that count against a cap: visitors' or the Gazette's. */
export const openOf = (markets: Market[], visitors: boolean) =>
  markets.filter((m) => m.status === "open" && (m.suggestedBy !== undefined) === visitors);

/** What a condition is about, whatever day it is asked for. */
export function conditionKey(condition: MarketCondition): string {
  switch (condition.kind) {
    case "business_open":
      return `business:${condition.residentId}`;
    case "relationship_status":
      return `relationship:${pairKey(condition.a, condition.b)}:${condition.status}`;
    case "resident_location":
      return `location:${condition.residentId}:${condition.location}`;
  }
}

export type NewMarket = MarketTemplate & { headline: string; openingProbability: number; suggestedBy?: Market["suggestedBy"] };

export function addMarket(ctx: Context, input: NewMarket): void {
  const { markets, clock } = ctx.world;
  const open = markets.filter((m) => m.status === "open");
  const visitors = input.suggestedBy !== undefined;
  const cap = visitors ? MAX_VISITOR_MARKETS : MAX_OPEN_MARKETS;
  if (openOf(markets, visitors).length >= cap) throw new Error(`there are already ${cap} open ${visitors ? "visitor " : ""}markets`);
  if (input.closeDay < clock.day) throw new Error("the close day has passed");
  const key = conditionKey(input.condition);
  if (open.some((m) => conditionKey(m.condition) === key)) throw new Error("there is already an open market on this");

  const market = Market.parse({ ...input, id: `m-${markets.length + 1}`, status: "open", openedDay: clock.day });
  markets.push(market);
  emit(ctx, { type: "market_opened", market: structuredClone(market) });
}

/** Closes and settles every market whose last day has ended. */
export function closeMarkets(ctx: Context): void {
  const world: World = ctx.world;
  for (const market of world.markets) {
    if (market.status !== "open" || market.closeDay >= world.clock.day) continue;
    market.status = "resolved";
    market.outcome = resolveCondition(world, market.condition);
    emit(ctx, { type: "market_closed", marketId: market.id });
    emit(ctx, { type: "market_resolved", marketId: market.id, outcome: market.outcome });
  }
}
