import { JOBS, MAX_NEWCOMERS, Persona, type JobId, type LocationId, type RoutineStep } from "@oddsville/shared";
import { emit, type Context } from "./context";
import { findResident, type World } from "./state";

export const NEWCOMER_MONEY = 60;

/** What a model (or the fallback) adds to the visitor's choices. */
export type Character = { traits: string[]; goals: string[]; secret: string };

export type NewcomerInput = {
  id: string;
  name: string;
  job: JobId;
  character: Character;
  look: string;
  by: string;
  address: string;
};

/** Newcomers who are staying; one on the way out no longer takes a room. */
const newcomers = (world: World) => world.residents.filter((r) => r.newcomer && !r.newcomer.leaving);

/** West or East Homes, whichever has fewer people living there. */
export function homeFor(world: World): LocationId {
  const count = (home: LocationId) => world.residents.filter((r) => r.persona.home === home).length;
  return count("east_homes") < count("west_homes") ? "east_homes" : "west_homes";
}

/** A working day around the job: code writes it, so every newcomer keeps a sensible routine. */
export function routineFor(home: LocationId, workplace: LocationId): RoutineStep[] {
  const lunch: LocationId = workplace === "square" ? "cafe" : "square";
  const evening: LocationId = workplace === "cafe" ? "park" : "cafe";
  return [
    { hour: 0, at: home, activity: "sleep" },
    { hour: 8, at: workplace, activity: "work" },
    { hour: 12, at: lunch, activity: "social" },
    { hour: 13, at: workplace, activity: "work" },
    { hour: 17, at: evening, activity: "social" },
    { hour: 21, at: home, activity: "rest" },
    { hour: 23, at: home, activity: "sleep" },
  ];
}

/** Why a newcomer cannot move in now, or nothing. */
export function moveInRefusal(world: World, id: string, name: string): string | undefined {
  const taken = world.residents.some((r) => r.persona.id === id || r.persona.name.toLowerCase() === name.toLowerCase());
  const gone = world.departed.some((d) => d.id === id);
  if (taken || gone) return `Someone called ${name} already ${gone ? "lived" : "lives"} in Oddsville.`;
  return undefined;
}

/** A leaving newcomer walks one hop a tick to the city, then leaves town. */
export function leaveTown(ctx: Context): void {
  const { world } = ctx;
  for (const resident of [...world.residents]) {
    if (!resident.newcomer?.leaving || resident.location !== "city") continue;
    world.residents = world.residents.filter((r) => r !== resident);
    const { id, name } = resident.persona;
    world.departed.push({ id, name, by: resident.newcomer.by });
    emit(ctx, { type: "resident_left", residentId: id, name, by: resident.newcomer.by });
  }
}

/** The newcomer arrives at home and starts living by the routine. */
export function addNewcomer(ctx: Context, input: NewcomerInput): void {
  const { world } = ctx;
  const refusal = moveInRefusal(world, input.id, input.name);
  if (refusal) throw new Error(refusal);
  const job = JOBS.find((j) => j.id === input.job);
  if (!job) throw new Error(`no job ${input.job}`);
  // A full town makes room: the newcomer who came first heads for the city.
  const staying = newcomers(world);
  if (staying.length >= MAX_NEWCOMERS) {
    const oldest = staying[0];
    if (oldest?.newcomer) {
      oldest.newcomer.leaving = true;
      delete oldest.errand;
    }
  }
  const home = homeFor(world);
  const persona = Persona.parse({
    id: input.id,
    name: input.name,
    job: job.label,
    traits: input.character.traits,
    goals: input.character.goals,
    relationships: [],
    startingMoney: NEWCOMER_MONEY,
    home,
    workplace: job.workplace,
    secrets: [{ id: "own", fact: input.character.secret }],
    routine: routineFor(home, job.workplace),
  });
  world.residents.push({
    persona,
    location: home,
    money: NEWCOMER_MONEY,
    lastWorkHour: -1,
    newcomer: { by: input.by, address: input.address, look: input.look, arrivedDay: world.clock.day },
  });
  if (!findResident(world, input.id)) throw new Error("the newcomer did not arrive");
  emit(ctx, { type: "resident_arrived", residentId: input.id, name: input.name, job: job.label, home, look: input.look, by: input.by });
}
