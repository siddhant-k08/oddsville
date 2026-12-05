import {
  findGuest,
  giftsOf,
  giftTotals,
  guestsFromIp,
  insertGuest,
  listGuests,
  recentEvents,
  renameGuest,
  touchClaim,
  type Db,
} from "@oddsville/db";
import { checkName, checkWhisper, guestName, WHISPER_EVERY_MS, type Destination, type Market, type MoveIn, type Side, type Suggestion } from "@oddsville/shared";
import { etherscanTx, GUEST_DOLLARS, noAsset, standings, type Player, type Standing, type Venue } from "@oddsville/uniswap";
import type { Town } from "../town";
import { createRateLimit } from "../ask/limit";

const UNIT = 10n ** 18n;
const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
/** A guest may claim again once a day, when this low. */
const RECLAIM_BELOW = 20n * UNIT;
const WALLETS_PER_IP_PER_DAY = 3;
export const AMOUNTS = [5, 10, 20] as const;
const BOARD_MS = 30_000;

/** A request the desk turns down, with what to tell the visitor. */
export class Refusal extends Error {
  constructor(
    readonly status: 400 | 401 | 404 | 409 | 429,
    message: string,
  ) {
    super(message);
  }
}

const tokens = (units: bigint) => Number(units / 10n ** 12n) / 1e6;

type Options = {
  db: Db;
  venue: Venue;
  town: Pick<Town, "view" | "recordVisitorTrade" | "suggest" | "moveIn" | "whisper" | "send" | "renameVisitor">;
  log: (message: string) => void;
  now?: () => number;
  /** Names already given out elsewhere, such as visitors' ENS names, which a newcomer may not take. */
  reserved?: (id: string) => boolean;
};

/** Everything a visitor does with their guest wallet: claim money, bet, see where they stand. */
export function createGuestDesk({ db, venue, town, log, now = Date.now, reserved = () => false }: Options) {
  const perGuest = createRateLimit({ perVisitor: 1, overall: Number.MAX_SAFE_INTEGER, windowMs: 30_000, now });
  const townWide = createRateLimit({ perVisitor: Number.MAX_SAFE_INTEGER, overall: 120, windowMs: HOUR_MS, now });
  const claims = createRateLimit({ perVisitor: WALLETS_PER_IP_PER_DAY, overall: 30, windowMs: HOUR_MS, now });
  const suggestions = createRateLimit({ perVisitor: Number.MAX_SAFE_INTEGER, overall: 6, windowMs: HOUR_MS, now });
  const suggesting = new Set<string>();
  const sends = createRateLimit({ perVisitor: 1, overall: Number.MAX_SAFE_INTEGER, windowMs: 20_000, now });
  const whispers = createRateLimit({ perVisitor: 1, overall: Number.MAX_SAFE_INTEGER, windowMs: WHISPER_EVERY_MS, now });
  const arrivals = createRateLimit({ perVisitor: Number.MAX_SAFE_INTEGER, overall: 6, windowMs: HOUR_MS, now });
  let board: { at: number; rows: Standing[] } | undefined;

  async function guestOf(token: string) {
    const address = venue.guestAddress(token).toLowerCase();
    const guest = await findGuest(db, address);
    if (!guest) throw new Refusal(401, "Get your test money first.");
    return guest;
  }

  /** What a YES share is worth now: its pool price, 1 or 0 once resolved, half once called off. NO is the rest. */
  function values(markets: Market[]): Record<string, number> {
    const prices = venue.prices();
    const value = (m: Market) =>
      m.status === "resolved" ? (m.outcome === "yes" ? 1 : 0) : m.cancelled ? 0.5 : (prices[m.id] ?? m.openingProbability);
    return Object.fromEntries(markets.map((m) => [m.id, value(m)]));
  }

  async function standingsNow(): Promise<Standing[]> {
    if (board && now() - board.at < BOARD_MS) return board.rows;
    const view = town.view();
    const players: Player[] = [
      ...[...view.residents, ...(view.departed ?? [])].map((r) => ({ address: venue.residentAddress(r.id), name: r.name, kind: "resident" as const })),
      ...(await listGuests(db)).map((g) => ({ address: g.address, name: g.name, kind: "visitor" as const })),
    ];
    const held = await venue.holdings(players.map((p) => p.address as `0x${string}`));
    const rows = standings(players, held, await giftTotals(db), values(view.markets));
    board = { at: now(), rows };
    return rows;
  }

  /** A wallet's shares by market: how many YES and NO it holds, only where it holds any. */
  function sharesOf(held: Map<string, bigint>): Record<string, { yes: number; no: number }> {
    const out: Record<string, { yes: number; no: number }> = {};
    for (const [asset, n] of held) {
      if (asset === "odd" || n === 0n) continue;
      const marketId = asset.endsWith(":no") ? asset.slice(0, -3) : asset;
      const row = (out[marketId] ??= { yes: 0, no: 0 });
      row[asset === noAsset(marketId) ? "no" : "yes"] = tokens(n);
    }
    return out;
  }

  async function me(token: string) {
    const guest = await guestOf(token);
    const held = (await venue.holdings([guest.address as `0x${string}`])).get(guest.address) ?? new Map<string, bigint>();
    const row = (await standingsNow()).find((r) => r.address.toLowerCase() === guest.address);
    const dollars = held.get("odd") ?? 0n;
    return {
      address: guest.address,
      name: guest.name,
      /** False while the first funding has not gone through; claiming again finishes it. */
      funded: (await giftsOf(db, guest.address)).has("odd"),
      dollars: tokens(dollars),
      shares: sharesOf(held),
      rank: row?.rank ?? null,
      profit: row?.profit ?? 0,
      canClaim: dollars < RECLAIM_BELOW && now() - guest.lastClaimAt.getTime() >= DAY_MS,
    };
  }

  return {
    /** A new guest wallet with money and gas, or a daily top-up. */
    async claim(token: string, rawName: string | undefined, ip: string) {
      const address = venue.guestAddress(token).toLowerCase();
      const guest = await findGuest(db, address);
      if (!guest) {
        const checked = rawName?.trim() ? checkName(rawName) : { ok: true as const, name: guestName(address) };
        if (!checked.ok) throw new Refusal(400, checked.reason);
        if ((await guestsFromIp(db, ip, new Date(now() - DAY_MS))) >= WALLETS_PER_IP_PER_DAY || !claims(ip)) {
          throw new Refusal(429, "This network has opened enough guest wallets for today.");
        }
        await insertGuest(db, { address, name: checked.name, ip });
        log(`guests: ${checked.name} (${address}) joined`);
      }
      // A wallet whose first funding failed is funded now; otherwise once a day, when nearly empty.
      const given = await giftsOf(db, address);
      if (given.has("odd")) {
        const left = (await venue.holdings([address as `0x${string}`])).get(address)?.get("odd") ?? 0n;
        const last = guest?.lastClaimAt.getTime() ?? 0;
        if (left >= RECLAIM_BELOW || now() - last < DAY_MS) {
          throw new Refusal(429, "You can top up once a day, when you have under 20 ODD.");
        }
      }
      await venue.fundGuest(token, GUEST_DOLLARS);
      await touchClaim(db, address, new Date(now()));
      board = undefined;
      return me(token);
    },

    me,
    standings: standingsNow,

    /**
     * Test gas and ODD for an outside agent's own Sepolia wallet, once a day. It joins the leaderboard and the list
     * of holders paid out at settlement, like a visitor.
     */
    async fundBot(address: string, ip: string) {
      const owner = address.toLowerCase();
      const known = await findGuest(db, owner);
      if (known && now() - known.lastClaimAt.getTime() < DAY_MS) throw new Refusal(429, "That wallet was funded within the last day.");
      if (!known) {
        if ((await guestsFromIp(db, ip, new Date(now() - DAY_MS))) >= WALLETS_PER_IP_PER_DAY || !claims(ip)) {
          throw new Refusal(429, "This network has funded enough wallets for today.");
        }
        await insertGuest(db, { address: owner, name: `Bot ${owner.slice(2, 6)}`, ip });
      } else if (!claims(ip)) throw new Refusal(429, "This network has funded enough wallets for today.");
      await touchClaim(db, owner, new Date(now()));
      await venue.fundWallet(owner as `0x${string}`, GUEST_DOLLARS);
      board = undefined;
      log(`bots: funded ${owner}`);
      return { address: owner, dollars: tokens(GUEST_DOLLARS) };
    },

    async rename(token: string, rawName: string) {
      const guest = await guestOf(token);
      const checked = checkName(rawName);
      if (!checked.ok) throw new Refusal(400, checked.reason);
      await renameGuest(db, guest.address, checked.name);
      await town.renameVisitor(guest.address, checked.name);
      board = undefined;
      return me(token);
    },

    /** The wallet's private key, for a visitor taking it elsewhere. Test funds only. */
    async key(token: string) {
      await guestOf(token);
      return { address: venue.guestAddress(token), privateKey: venue.guestKey(token) };
    },

    async trade(token: string, bet: { marketId: string; side: Side; amount: number }) {
      const guest = await guestOf(token);
      if (!AMOUNTS.includes(bet.amount as (typeof AMOUNTS)[number])) throw new Refusal(400, "Bet 5, 10 or 20.");
      const market = town.view().markets.find((m) => m.id === bet.marketId);
      if (market?.status !== "open") throw new Refusal(409, "This market is closed for trading.");
      if (!venue.pools()[bet.marketId]?.liquidity) throw new Refusal(409, "This market's pool is still opening. Try again in a few minutes.");
      if (!perGuest(guest.address)) throw new Refusal(429, "One bet every 30 seconds.");
      if (!townWide("all")) throw new Refusal(429, "The town is busy with bets. Try again in a few minutes.");
      const held = (await venue.holdings([guest.address as `0x${string}`])).get(guest.address) ?? new Map<string, bigint>();
      // Either side is paid in ODD: a NO bet splits ODD into YES and NO, then sells the YES.
      if ((held.get("odd") ?? 0n) < BigInt(bet.amount) * UNIT) throw new Refusal(400, "Not enough ODD for that bet.");
      const done = await venue.tradeAsGuest(token, bet);
      if (!done) throw new Refusal(409, "The bet did not go through. Try again.");
      await town.recordVisitorTrade({
        visitor: guest.name,
        address: venue.guestAddress(token),
        marketId: bet.marketId,
        side: bet.side,
        amount: done.spent,
        priceAfter: done.priceAfter,
        txRef: done.hash,
      });
      log(`guests: ${guest.name} bet ${bet.side.toUpperCase()} ${done.spent} on ${bet.marketId}, now ${Math.round(done.priceAfter * 100)}%`);
      board = undefined;
      return { hash: done.hash, url: etherscanTx(done.hash), priceAfter: done.priceAfter, me: await me(token) };
    },

    /** A visitor's market idea: once a day each, checked by code, written up by the Gazette. */
    async suggest(token: string, suggestion: Suggestion) {
      const guest = await guestOf(token);
      const last = town
        .view()
        .markets.filter((m) => m.suggestedBy?.address === guest.address)
        .map((m) => Date.parse(m.suggestedBy?.at ?? ""))
        .sort((a, b) => b - a)[0];
      if (last !== undefined && now() - last < DAY_MS) throw new Refusal(429, "You can suggest one market a day.");
      if (suggesting.has(guest.address)) throw new Refusal(429, "The Gazette is already looking at your last suggestion.");
      if (!suggestions("all")) throw new Refusal(429, "The Gazette has read enough suggestions this hour. Try again later.");
      suggesting.add(guest.address);
      try {
        const result = await town.suggest(suggestion, { name: guest.name, address: guest.address, at: new Date(now()).toISOString() });
        if (!result.ok) throw new Refusal(409, result.reason);
        return { market: result.market };
      } finally {
        suggesting.delete(guest.address);
      }
    },

    /** A visitor's own resident: one each, checked by code, written up by a model, funded like the rest. */
    async moveIn(token: string, request: MoveIn) {
      const guest = await guestOf(token);
      if (reserved(request.name.trim().toLowerCase())) throw new Refusal(409, "That name is taken.");
      if (suggesting.has(guest.address)) throw new Refusal(429, "Your last request is still being handled.");
      if (!arrivals("all")) throw new Refusal(429, "Enough people moved in this hour. Try again later.");
      suggesting.add(guest.address);
      try {
        const result = await town.moveIn(request, { name: guest.name, address: guest.address });
        if (!result.ok) throw new Refusal(409, result.reason);
        venue.addResident(result.residentId);
        board = undefined;
        return { residentId: result.residentId };
      } finally {
        suggesting.delete(guest.address);
      }
    },

    /** A private line to the guest's newcomer, once an hour. Nobody else sees it. */
    async whisper(token: string, raw: string) {
      const guest = await guestOf(token);
      const text = checkWhisper(raw);
      if (!text.ok) throw new Refusal(400, text.reason);
      if (!town.view().residents.some((r) => r.by === guest.name)) throw new Refusal(409, "You have no resident in town to whisper to.");
      if (!whispers(guest.address)) throw new Refusal(429, "You can whisper once an hour.");
      const result = await town.whisper(guest.address, text.value);
      if (!result.ok) throw new Refusal(409, result.reason);
      return { residentId: result.residentId };
    },

    /** The guest's newcomer goes where they are told (or, with null, goes back to their own life). */
    async send(token: string, to: Destination | null) {
      const guest = await guestOf(token);
      if (!sends(guest.address)) throw new Refusal(429, "One instruction every 20 seconds.");
      const result = await town.send(guest.address, to);
      if (!result.ok) throw new Refusal(409, result.reason);
      return { residentId: result.residentId };
    },

    async quote(marketId: string, side: Side, amount: number) {
      const after = await venue.quote(marketId, side, amount);
      if (after === undefined) throw new Refusal(404, "No pool for this market yet.");
      return { priceAfter: after };
    },

    /** The top ten, and the asking guest's own row wherever it is. */
    async leaderboard(token?: string) {
      const rows = await standingsNow();
      const address = token ? venue.guestAddress(token).toLowerCase() : undefined;
      const mine = address ? rows.find((r) => r.address.toLowerCase() === address) : undefined;
      const strip = (r: Standing) => ({ rank: r.rank, name: r.name, kind: r.kind, profit: r.profit, you: r === mine });
      return { top: rows.slice(0, 10).map(strip), you: mine ? strip(mine) : null, players: rows.length };
    },

    /** The latest bets on one market, residents' and visitors', newest first. */
    async trades(marketId: string) {
      const view = town.view();
      const names = Object.fromEntries([...view.residents, ...(view.departed ?? [])].map((r) => [r.id, r.name]));
      // A renamed visitor shows under their name today, though history keeps the old one.
      const visitors = new Map((await listGuests(db)).map((g) => [g.address, g.name]));
      const events = await recentEvents(db, ["trade_executed", "visitor_traded"], 300);
      return events
        .flatMap((e) => {
          if (e.type === "trade_executed" && e.marketId === marketId && e.txRef) {
            return [{ who: names[e.residentId] ?? e.residentId, kind: "resident", side: e.side, amount: e.amount, priceAfter: e.priceAfter, url: etherscanTx(e.txRef) }];
          }
          if (e.type === "visitor_traded" && e.marketId === marketId) {
            return [{ who: visitors.get(e.address.toLowerCase()) ?? e.visitor, kind: "visitor", side: e.side, amount: e.amount, priceAfter: e.priceAfter, url: etherscanTx(e.txRef) }];
          }
          return [];
        })
        .slice(-8)
        .reverse();
    },
  };
}
export type GuestDesk = ReturnType<typeof createGuestDesk>;
