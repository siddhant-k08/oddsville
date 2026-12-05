import { activeStep, hourOf, ITEMS, plansKnownTo, relationshipOf, type Resident, type World } from "@oddsville/engine";
import { LocationId } from "@oddsville/shared";
import type { AgentsState } from "./mind";

export { estimateTokens } from "../llm/types";

const RECENT = 8;
const CLIP = 160;

const goods = Object.entries(ITEMS)
  .map(([item, { price, at }]) => `${item} at ${at} costs ${price}`)
  .join(", ");

const SYSTEM = `You decide what residents of Oddsville, a small town, do next. Each one is a person with their own interests. Stay in character.
For each resident listed, choose exactly one action:
{"type":"move","to":LOCATION} walks toward a place. Locations: ${LocationId.options.join(", ")}.
{"type":"talk","to":RESIDENT_ID,"text":SPEECH} speaks to someone who is here with them, in at most 200 characters.
{"type":"work"} works a paid shift, only at their own workplace.
{"type":"buy","item":ITEM} buys something where it is sold: ${goods}.
{"type":"trade","marketId":ID,"side":"yes" or "no","amount":NUMBER} bets on an open market on its Uniswap pool: YES spends up to 20 dollars on shares and pushes the odds up, NO sells up to 20 shares and pushes them down.
{"type":"idle"} does nothing.
Rules: during a work block, stay at work or talk to people there unless there is a real reason to leave. Secrets stay secret unless the resident has a reason to tell. Do not repeat what was already said. Write plain sentences without long dashes.
Reply as {"actions":[{"residentId":ID,"action":ACTION}]} with one entry for each resident listed.`;

const clip = (text: string) => {
  const line = text.replace(/\s+/g, " ");
  return line.length > CLIP ? `${line.slice(0, CLIP - 3)}...` : line;
};

const pad = (n: number) => String(n).padStart(2, "0");

/** Everything one resident knows, as the model is told it. */
export function describeResident(world: World, state: AgentsState, resident: Resident): string {
  const { persona, location, money } = resident;
  const block = activeStep(persona.routine, world.clock.minute);
  const here = world.residents.filter((r) => r !== resident && r.location === location).map((r) => r.persona.id);
  const relationships = persona.relationships
    .map((r) => `${r.residentId} (${relationshipOf(world, persona.id, r.residentId)}): ${r.note}`)
    .join(" ");
  const memory = (state.minds[persona.id]?.memory ?? []).slice(-RECENT).map((m) => `- ${clip(m)}`);
  return [
    `## ${persona.id}: ${persona.name}, ${persona.job}`,
    `traits: ${persona.traits.join(", ")}`,
    `goals: ${persona.goals.join("; ")}`,
    `secrets: ${persona.secrets.map((s) => s.fact).join(" ")}`,
    `relationships: ${relationships}`,
    ...(plansKnownTo(world, persona.id).length > 0 ? [`private plans (as secret as your secrets): ${plansKnownTo(world, persona.id).join(". ")}.`] : []),
    `now: at ${location}; routine says ${block.activity} at ${block.at}; workplace ${persona.workplace}; money ${money}`,
    ...(resident.lastWorkHour === hourOf(world.clock) ? ["shift this hour: already worked, so do not choose work"] : []),
    here.length > 0 ? `here with you: ${here.join(", ")}` : "you are alone",
    "recent:",
    ...(memory.length > 0 ? memory : ["- nothing yet"]),
  ].join("\n");
}

/** One prompt for everyone thinking now. Odds are the live YES price by market id, when known. */
export function buildTownPrompt(
  world: World,
  state: AgentsState,
  ids: string[],
  odds: Record<string, number> = {},
) {
  const { day, minute } = world.clock;
  const markets = world.markets
    .filter((m) => m.status === "open")
    .map((m) => {
      const yes = Math.round((odds[m.id] ?? m.openingProbability) * 100);
      return `- ${m.id}: ${m.question} ${yes}% yes, closes end of day ${m.closeDay}, about ${m.subjects.join(", ")}`;
    });
  const thinkers = world.residents.filter((r) => ids.includes(r.persona.id));
  const prompt = [
    `Day ${day}, ${pad(Math.floor(minute / 60))}:${pad(minute % 60)}.`,
    markets.length > 0 ? ["Open markets:", ...markets].join("\n") : "Open markets: none, so nobody can trade.",
    ...thinkers.map((r) => describeResident(world, state, r)),
    `Give one action for each of: ${thinkers.map((r) => r.persona.id).join(", ")}.`,
  ].join("\n\n");
  return { system: SYSTEM, prompt };
}
