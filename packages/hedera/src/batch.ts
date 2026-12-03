import type { NewJob } from "@oddsville/db";
import type { WorldEvent, WorldEventType } from "@oddsville/shared";

export const MAX_MESSAGE_BYTES = 1024;

/** Events someone may want to point at, so each gets a message and a proof link of its own. */
const PROOF_WORTHY = new Set<WorldEventType>([
  "paid_answer",
  "receipt_revealed",
  "market_opened",
  "market_closed",
  "market_resolved",
  "trade_executed",
]);

const encode = (events: WorldEvent[]) => JSON.stringify({ v: 1, events });

const message = (events: WorldEvent[], feature: string): NewJob => ({
  topic: feature === "receipt_revealed" ? "receipts" : "world",
  body: encode(events),
  eventIds: events.map((e) => e.id),
  feature,
});

/**
 * Packs a tick's events into as few HCS messages as possible, in order. An event too big
 * for one message still travels alone and the SDK splits it into chunks.
 */
export function packEvents(events: WorldEvent[]): NewJob[] {
  const messages: NewJob[] = [];
  let routine: WorldEvent[] = [];
  const flush = () => {
    if (routine.length > 0) messages.push(message(routine, "world_events"));
    routine = [];
  };
  for (const event of events) {
    if (PROOF_WORTHY.has(event.type)) {
      flush();
      messages.push(message([event], event.type));
      continue;
    }
    if (routine.length > 0 && Buffer.byteLength(encode([...routine, event])) > MAX_MESSAGE_BYTES) flush();
    routine.push(event);
  }
  flush();
  return messages;
}
