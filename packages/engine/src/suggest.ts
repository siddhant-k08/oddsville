import { suggestionQuestion, type MarketTemplate, type Suggestion } from "@oddsville/shared";
import { conditionKey, MAX_VISITOR_MARKETS, openOf } from "./markets";
import { findResident, relationshipOf, type World } from "./state";

/** How far ahead a visitor's market may close: tomorrow to three days out. */
export const SUGGEST_DAYS = { min: 1, max: 3 } as const;

export type Checked = { ok: true; template: MarketTemplate } | { ok: false; reason: string };

/** Turns a visitor's pick into a market the resolver can settle, or says why the town will not open it. */
export function suggestionTemplate(world: World, suggestion: Suggestion): Checked {
  const nameOf = (id: string) => findResident(world, id)?.persona.name;
  const ids = suggestion.kind === "relationship_status" ? [suggestion.a, suggestion.b] : [suggestion.residentId];
  const unknown = ids.find((id) => !nameOf(id));
  if (unknown) return { ok: false, reason: `Nobody called ${unknown} lives in Oddsville.` };
  const { day } = world.clock;
  const { closeDay } = suggestion;
  if (closeDay < day + SUGGEST_DAYS.min || closeDay > day + SUGGEST_DAYS.max) {
    return { ok: false, reason: `Pick a close day from Day ${day + SUGGEST_DAYS.min} to Day ${day + SUGGEST_DAYS.max}.` };
  }

  const template = build(world, suggestion, (id) => nameOf(id) ?? id);
  if (!template.ok) return template;
  const key = conditionKey(template.template.condition);
  if (world.markets.some((m) => m.status === "open" && conditionKey(m.condition) === key)) {
    return { ok: false, reason: "There is already an open market on this. Bet on that one instead." };
  }
  if (openOf(world.markets, true).length >= MAX_VISITOR_MARKETS) {
    return { ok: false, reason: `Visitors already have ${MAX_VISITOR_MARKETS} markets open. Try again when one closes.` };
  }
  return template;
}

function build(world: World, s: Suggestion, nameOf: (id: string) => string): Checked {
  switch (s.kind) {
    case "business_open": {
      const business = world.businesses.find((b) => b.ownerId === s.residentId);
      if (!business) return { ok: false, reason: `${nameOf(s.residentId)} has no business to open.` };
      if (business.open) return { ok: false, reason: `${nameOf(s.residentId)}'s ${business.location} is already open, so the answer is known.` };
      return {
        ok: true,
        template: {
          condition: { kind: "business_open", residentId: s.residentId, day: s.closeDay },
          question: suggestionQuestion(s, nameOf, business.location),
          subjects: business.staff,
          closeDay: s.closeDay,
        },
      };
    }
    case "relationship_status":
      if (s.a === s.b) return { ok: false, reason: "Pick two different residents." };
      // Only a partnership can change, so any other pair's answer is already known.
      if (relationshipOf(world, s.a, s.b) !== "partners") {
        return { ok: false, reason: `${nameOf(s.a)} and ${nameOf(s.b)} are not partners, so nothing between them can change.` };
      }
      return {
        ok: true,
        template: {
          condition: { kind: "relationship_status", a: s.a, b: s.b, status: s.status },
          question: suggestionQuestion(s, nameOf),
          subjects: [s.a, s.b],
          closeDay: s.closeDay,
        },
      };
    case "resident_location":
      return {
        ok: true,
        template: {
          condition: { kind: "resident_location", residentId: s.residentId, location: s.location },
          question: suggestionQuestion(s, nameOf),
          subjects: [s.residentId],
          closeDay: s.closeDay,
        },
      };
  }
}
