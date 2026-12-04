import type { World } from "@oddsville/engine";
import type { WorldEvent } from "@oddsville/shared";
import { z } from "zod";

export const MEMORY_LIMIT = 30;

export const Mind = z.object({
  memory: z.array(z.string()),
  /** Something happened that they should react to at the next slot. */
  urgent: z.boolean(),
});
export type Mind = z.infer<typeof Mind>;

export const AgentsState = z.object({ minds: z.record(z.string(), Mind) });
export type AgentsState = z.infer<typeof AgentsState>;

export function createAgentsState(world: World): AgentsState {
  return { minds: Object.fromEntries(world.residents.map((r) => [r.persona.id, { memory: [], urgent: false }])) };
}

type Notice = { id: string; text: string; urgent?: boolean };

const pad = (n: number) => String(n).padStart(2, "0");
const timeOf = (minute: number) => `${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`;

/** Who learns what from one event. Walking and shifts are too ordinary to remember. */
function notices(world: World, event: WorldEvent): Notice[] {
  const nameOf = (id: string) => world.residents.find((r) => r.persona.id === id)?.persona.name ?? id;
  const everyone = (text: string, urgent: string[] = []) =>
    world.residents.map((r) => ({ id: r.persona.id, text, urgent: urgent.includes(r.persona.id) }));
  const question = (marketId: string) => world.markets.find((m) => m.id === marketId)?.question ?? marketId;

  switch (event.type) {
    case "resident_talked": {
      const { residentId, to, location, text } = event;
      const bystanders = world.residents
        .filter((r) => r.location === location && r.persona.id !== residentId && r.persona.id !== to)
        .map((r) => ({ id: r.persona.id, text: `${nameOf(residentId)} told ${nameOf(to)}: "${text}"` }));
      return [
        { id: residentId, text: `You told ${nameOf(to)}: "${text}"` },
        { id: to, text: `${nameOf(residentId)} told you: "${text}"`, urgent: true },
        ...bystanders,
      ];
    }
    case "item_bought":
      return [{ id: event.residentId, text: `You bought ${event.item} for ${event.price}.` }];
    case "rent_paid":
      return [{ id: event.residentId, text: `You paid ${event.amount} rent.` }];
    case "business_status_changed":
      return everyone(`${nameOf(event.residentId)}'s business is now ${event.open ? "open" : "closed"}.`);
    case "relationship_changed":
      return everyone(`${nameOf(event.a)} and ${nameOf(event.b)} are now ${event.status}.`, [event.a, event.b]);
    case "paid_answer":
      return [{ id: event.residentId, text: "You answered a paid question." }];
    case "receipt_revealed": {
      const kind = { truth: "the truth", lie: "a lie", refuse: "a refusal" }[event.mode];
      const text = `The Gazette revealed that a paid answer by ${nameOf(event.residentId)} was ${kind}: "${event.answer}"`;
      return everyone(text, [event.residentId]);
    }
    case "market_opened":
      return everyone(
        event.market.suggestedBy
          ? `A visitor, ${event.market.suggestedBy.name}, asked the Gazette for a market: "${event.market.question}"`
          : `A market opened: "${event.market.question}"`,
        event.market.subjects,
      );
    case "market_resolved":
      return everyone(`A market resolved ${event.outcome}: "${question(event.marketId)}"`);
    case "trade_executed":
      return [{ id: event.residentId, text: `You bought ${event.side} on "${question(event.marketId)}".` }];
    case "visitor_traded": {
      const subjects = world.markets.find((m) => m.id === event.marketId)?.subjects ?? [];
      const odds = Math.round(event.priceAfter * 100);
      const text = `A visitor, ${event.visitor}, bet ${event.side.toUpperCase()} on "${question(event.marketId)}". It is now ${odds}% yes.`;
      return subjects.map((id) => ({ id, text }));
    }
    case "resident_arrived": {
      const place = event.home === "west_homes" ? "West Homes" : "East Homes";
      return [
        ...world.residents
          .filter((r) => r.persona.id !== event.residentId)
          .map((r) => ({ id: r.persona.id, text: `A newcomer, ${event.name} (${event.job}), moved into ${place}.` })),
        { id: event.residentId, text: `You just moved into ${place} in Oddsville. You know nobody yet.`, urgent: true },
      ];
    }
    case "resident_left":
      return everyone(`${event.name} packed up and left Oddsville for the city.`);
    case "resident_set_off": {
      const name = world.residents.find((r) => r.persona.id === event.residentId)?.persona.name ?? event.residentId;
      return [
        ...world.residents
          .filter((r) => r.persona.id !== event.residentId)
          .map((r) => ({ id: r.persona.id, text: `${name} was seen leaving for the city with a packed bag.` })),
        { id: event.residentId, text: "You took the city job. You are leaving for the city today, for good.", urgent: true },
      ];
    }
    case "delivery_missed":
      return everyone(`The delivery to the ${event.location.replace("_", " ")} did not come today.`);
    case "resident_moved":
    case "resident_worked":
    case "market_closed":
    case "season_started":
      return [];
    case "defi_decision":
      return [{ id: event.residentId, text: `You ${event.action === "hold" ? "held" : `bought ${event.action === "buy_yes" ? "YES" : "NO"}`} on ${question(event.marketId)}: ${event.reason}` }];
    case "tip_refunded":
      return [{ id: event.residentId, text: "A tip you sold was refunded: it missed, or its market was called off." }];
  }
}

/** Adds what happened to each resident's memory. The world is the one the events led to. */
export function observe(state: AgentsState, world: World, events: WorldEvent[]): AgentsState {
  const next = structuredClone(state);
  for (const event of events) {
    const when = `Day ${event.day} ${timeOf(event.minute)}`;
    for (const notice of notices(world, event)) {
      const mind = next.minds[notice.id];
      if (!mind) continue;
      mind.memory.push(`${when} ${notice.text}`);
      mind.memory.splice(0, mind.memory.length - MEMORY_LIMIT);
      if (notice.urgent) mind.urgent = true;
    }
  }
  return next;
}

function setUrgent(state: AgentsState, ids: string[], urgent: boolean): AgentsState {
  const next = structuredClone(state);
  for (const id of ids) {
    const mind = next.minds[id];
    if (mind) mind.urgent = urgent;
  }
  return next;
}

/** Adds a private note to one resident's memory. */
export function remember(state: AgentsState, id: string, clock: { day: number; minute: number }, note: string): AgentsState {
  const next = structuredClone(state);
  const mind = next.minds[id];
  if (mind) {
    mind.memory.push(`Day ${clock.day} ${timeOf(clock.minute)} ${note}`);
    mind.memory.splice(0, mind.memory.length - MEMORY_LIMIT);
  }
  return next;
}

/** Asks a resident to think at the next slot, for example when odds about them move. */
export const nudge = (state: AgentsState, id: string) => setUrgent(state, [id], true);
/** Marks residents as being asked now. */
export const attend = (state: AgentsState, ids: string[]) => setUrgent(state, ids, false);
