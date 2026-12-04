/** Things that happen to the town from outside a tick: a paid answer, a new market, a reveal. */
import type { AnswerMode } from "@oddsville/shared";
import { emit, type Context } from "./context";
import { addMarket, type NewMarket } from "./markets";
import { addNewcomer, type NewcomerInput } from "./newcomer";
import { createRng } from "./rng";
import { findResident, type World } from "./state";

function apply(world: World, change: (ctx: Context) => void) {
  const draft = structuredClone(world);
  const ctx: Context = { world: draft, rng: createRng(draft.rng), events: [], effects: [], rejected: [] };
  change(ctx);
  return { world: draft, events: ctx.events };
}

export const recordPaidAnswer = (world: World, answer: { residentId: string; questionId: string; commitment: string }) =>
  apply(world, (ctx) => {
    if (!findResident(ctx.world, answer.residentId)) throw new Error(`no resident ${answer.residentId}`);
    emit(ctx, { type: "paid_answer", ...answer });
  });

export const openMarket = (world: World, market: NewMarket) => apply(world, (ctx) => addMarket(ctx, market));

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
