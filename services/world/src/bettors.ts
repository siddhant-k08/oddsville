import { findGuest, recentEvents, tipsBoughtBy, type Db } from "@oddsville/db";
import type { BettorEntry } from "@oddsville/ens";
import { checkNewcomerName, type Market, type WorldEvent } from "@oddsville/shared";
import type { Standing, Venue } from "@oddsville/uniswap";
import { z } from "zod";
import { Refusal } from "./guests/desk";
import type { Town } from "./town";

/** The most visitors the town will name: each costs town-paid transactions. */
export const MAX_BETTORS = 20;
const TRADES = 3000;

const Saved = z.record(
  z.string(),
  z.object({
    label: z.string(),
    resolver: z.string().optional(),
    subname: z.boolean().default(false),
    /** The record last written, so an unchanged one is not written again. */
    written: z.string().optional(),
  }),
);
export type Bettors = z.infer<typeof Saved>;

type Options = {
  db: Db;
  town: Pick<Town, "view">;
  venue: Pick<Venue, "guestAddress" | "pools">;
  parent: string;
  standings: () => Promise<Standing[]>;
  ens: {
    /** Names the bettor, filling in `entry` as each step lands; `save` keeps it. */
    name: (entry: BettorEntry, owner: `0x${string}`, records: Record<string, string>, save: () => Promise<void>) => Promise<void>;
    update: (entry: BettorEntry, records: Record<string, string>) => Promise<void>;
  };
  load: () => Promise<unknown>;
  save: (bettors: Bettors) => Promise<void>;
  log: (message: string) => void;
};

/** Markets this wallet backed on the winning side that have since settled in the book. */
export function winsOf(address: string, trades: WorldEvent[], markets: Market[], settled: (marketId: string) => boolean): string[] {
  const outcome = new Map(markets.filter((m) => m.status === "resolved" && !m.cancelled).map((m) => [m.id, m.outcome]));
  const won = trades.flatMap((e) =>
    e.type === "visitor_traded" && e.address.toLowerCase() === address && outcome.get(e.marketId) === e.side && settled(e.marketId) ? [e.marketId] : [],
  );
  return [...new Set(won)];
}

/** `name.oddsville.eth` for visitors who won: their profit, wins and tips bought, as records on a name they own. */
export async function createBettors(options: Options) {
  const { db, town, venue, parent, standings, ens, log } = options;
  const bettors = Saved.parse((await options.load()) ?? {});
  const working = new Set<string>();
  const persist = () => options.save(bettors);

  const wins = async (address: string) =>
    winsOf(address, await recentEvents(db, ["visitor_traded"], TRADES), town.view().markets, (id) => Boolean(venue.pools()[id]?.paidOut));

  async function records(address: string, display: string) {
    const row = (await standings()).find((r) => r.address.toLowerCase() === address);
    const won = await wins(address);
    return {
      description: `${display}, a visitor who bet on Oddsville and won.`,
      "oddsville.profit": String(Math.round(row?.profit ?? 0)),
      "oddsville.wins": String(won.length),
      "oddsville.tips-bought": String(await tipsBoughtBy(db, address)),
    };
  }

  /** Finishes or refreshes one name. A failure is logged and tried again by the next round. */
  async function bring(address: string) {
    const entry = bettors[address];
    if (!entry || working.has(address)) return;
    working.add(address);
    try {
      const guest = await findGuest(db, address);
      const next = await records(address, guest?.name ?? entry.label);
      const fingerprint = JSON.stringify(next);
      if (!entry.subname) {
        await ens.name(entry, address as `0x${string}`, next, persist);
        entry.written = fingerprint;
        log(`bettors: ${entry.label}.${parent} belongs to ${address}`);
      } else if (entry.written !== fingerprint) {
        await ens.update(entry, next);
        entry.written = fingerprint;
      } else return;
      await persist();
    } catch (error) {
      log(`bettors: ${entry.label}: ${error instanceof Error ? error.message.slice(0, 200) : String(error)}`);
    } finally {
      working.delete(address);
    }
  }

  async function addressOf(token: string) {
    const address = venue.guestAddress(token).toLowerCase();
    if (!(await findGuest(db, address))) throw new Refusal(401, "Get your test money first.");
    return address;
  }

  async function status(token: string) {
    const address = await addressOf(token);
    const entry = bettors[address];
    return {
      parent,
      wins: (await wins(address)).length,
      left: Math.max(0, MAX_BETTORS - Object.keys(bettors).length),
      name: entry ? `${entry.label}.${parent}` : null,
      ready: Boolean(entry?.subname),
    };
  }

  return {
    status,
    /** Reserves the name at once; the transactions follow. */
    async claim(token: string, raw: string) {
      const address = await addressOf(token);
      if (bettors[address]) throw new Refusal(409, "You already have a name.");
      const checked = checkNewcomerName(raw);
      if (!checked.ok) throw new Refusal(400, checked.reason);
      if ((await wins(address)).length === 0) throw new Refusal(409, "Names go to winners: back the right side of a market and wait for it to pay out.");
      const { id } = checked.value;
      const view = town.view();
      const taken = [...view.residents.map((r) => r.id), ...(view.departed ?? []).map((r) => r.id), ...Object.values(bettors).map((b) => b.label)];
      if (taken.includes(id)) throw new Refusal(409, "That name is taken.");
      // Checked again after the awaits, so two claims cannot slip past the cap or share a name.
      if (bettors[address] || Object.values(bettors).some((b) => b.label === id)) throw new Refusal(409, "That name is taken.");
      if (Object.keys(bettors).length >= MAX_BETTORS) throw new Refusal(409, "The town has handed out all its visitor names.");
      bettors[address] = { label: id, subname: false };
      await persist();
      void bring(address);
      return status(token);
    },
    /** Names that are not finished, and records that have changed. */
    async sync() {
      for (const address of Object.keys(bettors)) await bring(address);
    },
    /** Names visitors hold, which newcomers may not take. */
    taken: (id: string) => Object.values(bettors).some((b) => b.label === id),
  };
}
export type BettorDesk = Awaited<ReturnType<typeof createBettors>>;
