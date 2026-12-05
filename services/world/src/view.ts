import type { readEvents } from "@oddsville/db";
import type { World } from "@oddsville/engine";
import { hashscanTransaction } from "@oddsville/hedera";
import type { LogEntry, TownView } from "@oddsville/shared";

export type TownState = Omit<TownView, "tickMs">;

/** What visitors may see: no secrets, goals, routines or memories. */
export function publicView(world: World): TownState {
  return structuredClone({
    clock: world.clock,
    residents: world.residents.map(({ persona, location, money, newcomer, sent }) => ({
      id: persona.id,
      name: persona.name,
      job: persona.job,
      location,
      money,
      ...(newcomer ? { look: newcomer.look, by: newcomer.by } : {}),
      ...(sent && sent.until >= world.clock.tick ? { sentTo: sent.to } : {}),
    })),
    businesses: world.businesses.map(({ location, ownerId, open }) => ({ location, ownerId, open })),
    partners: Object.entries(world.relationships)
      .filter(([, status]) => status === "partners")
      .map(([key]) => key.split("|") as [string, string]),
    markets: world.markets,
    departed: world.departed.map(({ id, name }) => ({ id, name })),
  });
}

type Stored = Awaited<ReturnType<typeof readEvents>>[number];

/** Groups confirmed events (newest first) back into the messages that carried them. */
export function groupLog(rows: Stored[], limit = 12): LogEntry[] {
  const entries = new Map<string, LogEntry>();
  for (const { event, consensusTimestamp } of rows) {
    if (!consensusTimestamp) continue;
    let entry = entries.get(consensusTimestamp);
    if (!entry) {
      if (entries.size === limit) break;
      entry = { consensusTimestamp, url: hashscanTransaction(consensusTimestamp), events: [] };
      entries.set(consensusTimestamp, entry);
    }
    entry.events.unshift(event);
  }
  return [...entries.values()];
}
