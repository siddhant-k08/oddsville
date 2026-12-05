/** Things that happen to the town from outside a tick: a paid answer, a new market, a reveal. */
import type { AnswerMode, LocationId, WorldEvent } from "@oddsville/shared";
import { emit, type Context } from "./context";
import { addMarket, type NewMarket } from "./markets";
import { addNewcomer, type NewcomerInput } from "./newcomer";
import { createRng } from "./rng";
import { findResident, type World } from "./state";
import { SENT_TICKS } from "./tick";

function apply(world: World, change: (ctx: Context) => void) {
  const draft = structuredClone(world);
  const ctx: Context = { world: draft, rng: createRng(draft.rng), events: [], effects: [], rejected: [] };
  change(ctx);
  return { world: draft, events: ctx.events };
}

export const recordPaidAnswer = (world: World, answer: { residentId: string; questionId: string; commitment: string; marketId?: string }) =>
  apply(world, (ctx) => {
    if (!findResident(ctx.world, answer.residentId)) throw new Error(`no resident ${answer.residentId}`);
    emit(ctx, { type: "paid_answer", ...answer });
  });

/** Announces a town started from scratch, with its season. */
export const startSeason = (world: World, season: number, scenario: string) =>
  apply(world, (ctx) => emit(ctx, { type: "season_started", season, scenario }));

/** The broker's trading decision on a market's Hedera pool. */
export const recordDefiDecision = (world: World, decision: Omit<Extract<WorldEvent, { type: "defi_decision" }>, "id" | "tick" | "day" | "minute" | "type">) =>
  apply(world, (ctx) => emit(ctx, { type: "defi_decision", ...decision }));

/** A tip's price went back to its buyer. */
export const recordTipRefund = (
  world: World,
  refund: { questionId: string; residentId: string; marketId: string; to: string; amount: string; asset: string; ref: string },
) => apply(world, (ctx) => emit(ctx, { type: "tip_refunded", ...refund }));

/** A visitor sends their newcomer somewhere, or lets them be (`to` null). Their moves are public as always. */
export const sendResident = (world: World, residentId: string, to: LocationId | null) =>
  apply(world, (ctx) => {
    const resident = findResident(ctx.world, residentId);
    if (!resident?.newcomer || resident.newcomer.leaving) throw new Error("only a newcomer who is staying can be sent somewhere");
    delete resident.errand;
    if (to) resident.sent = { to, until: ctx.world.clock.tick + SENT_TICKS };
    else delete resident.sent;
  });

export const openMarket = (world: World, market: NewMarket) => apply(world, (ctx) => addMarket(ctx, market));

/** Calls off a visitor's market: it closes for good, and its pool with it. */
export const cancelMarket = (world: World, marketId: string) =>
  apply(world, (ctx) => {
    const market = ctx.world.markets.find((m) => m.id === marketId);
    if (!market?.suggestedBy || market.status !== "open") throw new Error("only an open visitor market can be cancelled");
    market.status = "closed";
    market.cancelled = true;
    emit(ctx, { type: "market_closed", marketId, cancelled: true });
  });

/** Sends a newcomer packing: they walk to the city, and the departure is announced when they get there. */
export const sendAway = (world: World, residentId: string) =>
  apply(world, (ctx) => {
    const resident = findResident(ctx.world, residentId);
    if (!resident?.newcomer || resident.newcomer.leaving) throw new Error("only a newcomer who is staying can be sent away");
    resident.newcomer.leaving = true;
    delete resident.errand;
  });

/** A visitor's new name, wherever the town shows who brought or asked for something. History keeps the old one. */
export const renameVisitor = (world: World, address: string, name: string) =>
  apply(world, (ctx) => {
    const same = (other: string) => other.toLowerCase() === address.toLowerCase();
    for (const { newcomer } of ctx.world.residents) if (newcomer && same(newcomer.address)) newcomer.by = name;
    for (const { suggestedBy } of ctx.world.markets) if (suggestedBy && same(suggestedBy.address)) suggestedBy.name = name;
  });

/** A visitor's newcomer moves in. */
export const moveIn = (world: World, newcomer: NewcomerInput) => apply(world, (ctx) => addNewcomer(ctx, newcomer));

export type Reveal = {
  questionId: string;
  residentId: string;
  mode: AnswerMode;
  answer: string;
  salt: string;
  commitment: string;
};

/** The Reckoning: what was committed is now opened for anyone to check. */
export const recordReveals = (world: World, reveals: Reveal[]) =>
  apply(world, (ctx) => {
    for (const reveal of reveals) emit(ctx, { type: "receipt_revealed", ...reveal });
  });

export type Trade = { residentId: string; marketId: string; side: "yes" | "no"; amount: number; priceAfter: number; txRef: string };

/** A trade that went through on the market's pool. */
export const recordTrade = (world: World, trade: Trade) =>
  apply(world, (ctx) => {
    if (!findResident(ctx.world, trade.residentId)) throw new Error(`no resident ${trade.residentId}`);
    if (!ctx.world.markets.some((m) => m.id === trade.marketId)) throw new Error(`no market ${trade.marketId}`);
    const { residentId, marketId, side, amount, priceAfter, txRef } = trade;
    emit(ctx, { type: "trade_executed", residentId, marketId, side, amount, priceAfter, txRef });
  });

export type VisitorTrade = Omit<Trade, "residentId"> & { visitor: string; address: string };

/** A visitor's bet that went through on the market's pool. */
export const recordVisitorTrade = (world: World, trade: VisitorTrade) =>
  apply(world, (ctx) => {
    if (!ctx.world.markets.some((m) => m.id === trade.marketId)) throw new Error(`no market ${trade.marketId}`);
    const { visitor, address, marketId, side, amount, priceAfter, txRef } = trade;
    emit(ctx, { type: "visitor_traded", visitor, address, marketId, side, amount, priceAfter, txRef });
  });
