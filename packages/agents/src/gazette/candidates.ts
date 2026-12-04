import { conditionKey, MAX_OPEN_MARKETS, openOf, type World } from "@oddsville/engine";
import type { MarketTemplate } from "@oddsville/shared";

const PRINT_HOURS = [8, 12, 16, 20];

/** The Gazette goes to print four times a day. */
export const gazetteDue = (clock: { minute: number }): boolean =>
  clock.minute % 60 === 0 && PRINT_HOURS.includes(clock.minute / 60);

/** Every market that could be opened now. Code writes the question, so it matches how it is settled. */
export function marketCandidates(world: World): MarketTemplate[] {
  const open = world.markets.filter((m) => m.status === "open");
  if (openOf(world.markets, false).length >= MAX_OPEN_MARKETS) return [];
  const nameOf = (id: string) => world.residents.find((r) => r.persona.id === id)?.persona.name ?? id;
  const tomorrow = world.clock.day + 1;
  const openingDay = Math.max(3, tomorrow);

  const businesses = world.businesses
    .filter((b) => !b.open)
    .map((b): MarketTemplate => ({
      condition: { kind: "business_open", residentId: b.ownerId, day: openingDay },
      question: `Will ${nameOf(b.ownerId)}'s ${b.location} open by the end of Day ${openingDay}?`,
      subjects: b.staff,
      closeDay: openingDay,
    }));
  const partnerships = Object.entries(world.relationships)
    .filter(([, status]) => status === "partners")
    .map(([key]): MarketTemplate => {
      const [a = "", b = ""] = key.split("|");
      return {
        condition: { kind: "relationship_status", a, b, status: "partners" },
        question: `Will ${nameOf(a)} and ${nameOf(b)} still be partners at the end of Day ${tomorrow}?`,
        subjects: [a, b],
        closeDay: tomorrow,
      };
    });
  const departures = world.residents
    .filter((r) => r.location !== "city")
    .map(({ persona }): MarketTemplate => ({
      condition: { kind: "resident_location", residentId: persona.id, location: "city" },
      question: `Will ${persona.name} be in the city at the end of Day ${tomorrow}?`,
      subjects: [persona.id],
      closeDay: tomorrow,
    }));

  const taken = new Set(open.map((m) => conditionKey(m.condition)));
  return [...businesses, ...partnerships, ...departures].filter((c) => !taken.has(conditionKey(c.condition)));
}
