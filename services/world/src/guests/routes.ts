import { Destination, MoveIn, Side, Suggestion } from "@oddsville/shared";
import { Hono, type Context } from "hono";
import { z } from "zod";
import { visitorOf } from "../ask/demo";
import type { BettorDesk } from "../bettors";
import { Refusal, type GuestDesk } from "./desk";

const Token = z.string().regex(/^[0-9a-f]{64}$/);
const Send = z.object({ to: Destination.nullable() });
const BotFund = z.object({ address: z.string().regex(/^0x[0-9a-fA-F]{40}$/) });
const Bet = z.object({ marketId: z.string().min(1).max(40), side: Side, amount: z.number() });

const tokenOf = (c: Context) => {
  const parsed = Token.safeParse(c.req.header("x-guest-token"));
  if (!parsed.success) throw new Refusal(401, "Send your guest token in the x-guest-token header.");
  return parsed.data;
};

/** Guest wallets: `/guest/*`, plus the public leaderboard, quotes and a market's latest trades. */
export function guestRoutes(desk: GuestDesk, log: (message: string) => void, bettors?: Pick<BettorDesk, "status" | "claim">) {
  const app = new Hono();
  app.onError((error, c) => {
    if (error instanceof Refusal) return c.json({ error: error.message }, error.status);
    log(`guests: ${error instanceof Error ? error.message : String(error)}`);
    return c.json({ error: "Something went wrong on the chain. Try again in a minute." }, 502);
  });
  const body = async (c: Context) => (await c.req.json().catch(() => ({}))) as Record<string, unknown>;

  app.post("/bot/fund", async (c) => {
    const body = BotFund.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "send {\"address\": \"0x...\"}" }, 400);
    return c.json(await desk.fundBot(body.data.address, visitorOf(c)));
  });
  app.post("/guest/claim", async (c) => {
    const { name } = await body(c);
    return c.json(await desk.claim(tokenOf(c), typeof name === "string" ? name : undefined, visitorOf(c)));
  });
  app.get("/guest/me", async (c) => c.json(await desk.me(tokenOf(c))));
  app.post("/guest/name", async (c) => {
    const { name } = await body(c);
    if (typeof name !== "string") throw new Refusal(400, "Send a name.");
    return c.json(await desk.rename(tokenOf(c), name));
  });
  app.post("/guest/key", async (c) => c.json(await desk.key(tokenOf(c))));
  app.post("/guest/trade", async (c) => {
    const bet = Bet.safeParse(await body(c));
    if (!bet.success) throw new Refusal(400, "Send a marketId, a side (yes or no) and an amount.");
    return c.json(await desk.trade(tokenOf(c), bet.data));
  });
  app.post("/guest/suggest", async (c) => {
    const suggestion = Suggestion.safeParse(await body(c));
    if (!suggestion.success) throw new Refusal(400, "Pick a kind of market, its residents and a close day.");
    return c.json(await desk.suggest(tokenOf(c), suggestion.data));
  });
  app.post("/guest/move-in", async (c) => {
    const request = MoveIn.safeParse(await body(c));
    if (!request.success) throw new Refusal(400, "Send a name, a job, a one-line personality and a look.");
    return c.json(await desk.moveIn(tokenOf(c), request.data));
  });
  app.post("/guest/whisper", async (c) => {
    const { text } = await body(c);
    if (typeof text !== "string") throw new Refusal(400, "Send the text to whisper.");
    return c.json(await desk.whisper(tokenOf(c), text));
  });
  if (bettors) {
    app.get("/guest/ens", async (c) => c.json(await bettors.status(tokenOf(c))));
    app.post("/guest/ens", async (c) => {
      const { name } = await body(c);
      if (typeof name !== "string") throw new Refusal(400, "Send a name.");
      return c.json(await bettors.claim(tokenOf(c), name));
    });
  }
  app.post("/guest/send", async (c) => {
    const parsed = Send.safeParse(await body(c));
    if (!parsed.success) throw new Refusal(400, "Pick a place in town.");
    return c.json(await desk.send(tokenOf(c), parsed.data.to));
  });
  app.get("/quote", async (c) => {
    const side = Side.safeParse(c.req.query("side"));
    const amount = Number(c.req.query("amount"));
    if (!side.success || !(amount > 0) || amount > 1000) throw new Refusal(400, "Ask with marketId, side and amount.");
    return c.json(await desk.quote(c.req.query("marketId") ?? "", side.data, amount));
  });
  app.get("/leaderboard", async (c) => {
    const token = Token.safeParse(c.req.header("x-guest-token"));
    return c.json(await desk.leaderboard(token.success ? token.data : undefined));
  });
  app.get("/markets/:id/trades", async (c) => c.json({ trades: await desk.trades(c.req.param("id")) }));
  return app;
}
