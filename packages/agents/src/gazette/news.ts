import type { World } from "@oddsville/engine";
import type { WorldEvent, WorldEventType } from "@oddsville/shared";

/** The kinds of public event worth printing. */
export const NEWSWORTHY: WorldEventType[] = [
  "resident_talked",
  "resident_arrived",
  "resident_left",
  "resident_set_off",
  "delivery_missed",
  "relationship_changed",
  "business_status_changed",
  "market_opened",
  "market_resolved",
  "paid_answer",
  "receipt_revealed",
  "tip_refunded",
];

const pad = (n: number) => String(n).padStart(2, "0");

export function newsLine(world: World, event: WorldEvent): string {
  const nameOf = (id: string) => world.residents.find((r) => r.persona.id === id)?.persona.name ?? id;
  const question = (id: string) => world.markets.find((m) => m.id === id)?.question ?? id;
  const when = `Day ${event.day} ${pad(Math.floor(event.minute / 60))}:${pad(event.minute % 60)}`;
  const what = (): string => {
    switch (event.type) {
      case "resident_talked":
        return `${nameOf(event.residentId)} told ${nameOf(event.to)}: "${event.text}"`;
      case "resident_left":
        return `${event.name} left Oddsville for the city.`;
      case "resident_set_off":
        return `${nameOf(event.residentId)} left for the city with a packed bag.`;
      case "delivery_missed":
        return `The delivery to the ${event.location.replace("_", " ")} did not come today.`;
      case "resident_arrived":
        return `${event.name}, a new ${event.job.toLowerCase()}, moved to town.`;
      case "relationship_changed":
        return `${nameOf(event.a)} and ${nameOf(event.b)} are now ${event.status}.`;
      case "business_status_changed":
        return `${nameOf(event.residentId)}'s business is now ${event.open ? "open" : "closed"}.`;
      case "market_opened":
        return event.market.suggestedBy
          ? `A visitor, ${event.market.suggestedBy.name}, had a market opened: ${event.market.question}`
          : `A market opened: ${event.market.question}`;
      case "market_closed":
        return event.cancelled ? `A market was called off: ${question(event.marketId)}` : `A market closed: ${question(event.marketId)}`;
      case "market_resolved":
        return `A market resolved ${event.outcome}: ${question(event.marketId)}`;
      case "paid_answer":
        return `Someone paid ${nameOf(event.residentId)} to answer a question.`;
      case "defi_decision":
        return `${nameOf(event.residentId)} traded on Hedera: ${event.action.replace("_", " ")} on "${question(event.marketId)}".`;
      case "tip_refunded":
        return `The buyer of ${nameOf(event.residentId)}'s tip on "${question(event.marketId)}" got their money back.`;
      case "receipt_revealed":
        return `A paid answer by ${nameOf(event.residentId)} was revealed as ${event.mode}: "${event.answer}"`;
      default:
        return event.type;
    }
  };
  return `${when} ${what()}`;
}
