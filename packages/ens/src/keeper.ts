import { changedKeys, deriveRecords, ODDS, readOddsRecord, TOWN_KEYS, type LiveKey, type TownFacts } from "./records";

export type Signer = "resident" | "town";

/** Where records live. The real one is ENS on Sepolia. */
export type RecordStore = {
  read: (residentId: string) => Promise<Record<string, string>>;
  /** Writes text records signed by the resident or by the town, and returns the transaction. */
  write: (residentId: string, as: Signer, records: Record<string, string>) => Promise<string>;
};

type Options = {
  store: RecordStore;
  facts: () => Promise<TownFacts[]>;
  /** Most writes a resident may make in any hour. */
  perHour: number;
  now?: () => number;
  onWrite?: (residentId: string, transaction: string) => Promise<void>;
  log: (message: string) => void;
};

const HOUR = 60 * 60 * 1000;
const describeError = (error: unknown) => (error instanceof Error ? error.message.slice(0, 300) : String(error));

/**
 * Keeps each resident's records in step with the town, writing only what has meaningfully changed,
 * and reads their odds back the way anyone else would.
 */
export function createKeeper({ store, facts, perHour, now = Date.now, onWrite, log }: Options) {
  /** The last records seen on chain, which is the truth after a restart. */
  const known = new Map<string, Record<string, string>>();
  const recent = new Map<string, number[]>();
  let odds: Record<string, number> = {};

  const mayWrite = (residentId: string) => (recent.get(residentId) ?? []).filter((at) => at > now() - HOUR).length < perHour;

  async function publish(residentId: string, as: Signer, keys: LiveKey[], next: Record<LiveKey, string>) {
    const records = Object.fromEntries(keys.map((key) => [key, next[key]]));
    const transaction = await store.write(residentId, as, records);
    known.set(residentId, { ...known.get(residentId), ...records });
    if (as === "resident") recent.set(residentId, [...(recent.get(residentId) ?? []).filter((at) => at > now() - HOUR), now()]);
    log(`ens: ${residentId} ${keys.join(", ")} written by the ${as}: ${transaction}`);
    await onWrite?.(residentId, transaction);
  }

  return {
    /** Writes whatever is due, one resident at a time. A failure waits for the next round. */
    async sync() {
      for (const resident of await facts()) {
        const { residentId } = resident;
        try {
          const current = known.get(residentId) ?? (await store.read(residentId));
          known.set(residentId, current);
          const next = deriveRecords(resident);
          const due = changedKeys(current, next);
          const own = due.filter((key) => !TOWN_KEYS.includes(key));
          if (own.length > 0 && mayWrite(residentId)) await publish(residentId, "resident", own, next);
          const towns = due.filter((key) => TOWN_KEYS.includes(key));
          if (towns.length > 0) await publish(residentId, "town", towns, next);
        } catch (error) {
          log(`ens: could not update ${residentId}: ${describeError(error)}`);
        }
      }
    },
    /** Reads every resident's records from ENS, keeping them all. Residents think with the odds. */
    async readOdds() {
      const found: Record<string, number> = {};
      for (const { residentId } of await facts()) {
        try {
          const records = await store.read(residentId);
          known.set(residentId, records);
          Object.assign(found, readOddsRecord(records[ODDS]));
        } catch (error) {
          log(`ens: could not read ${residentId}: ${describeError(error)}`);
        }
      }
      odds = found;
      return found;
    },
    odds: () => odds,
    records: (residentId: string) => known.get(residentId) ?? {},
  };
}
export type Keeper = ReturnType<typeof createKeeper>;
