import type { Persona, RoutineStep } from "@oddsville/shared";
import type { WorldConfig } from "../index";

const day = (home: Persona["home"], work: Persona["workplace"]): RoutineStep[] => [
  { hour: 0, at: home, activity: "sleep" },
  { hour: 8, at: work, activity: "work" },
  { hour: 17, at: "cafe", activity: "social" },
  { hour: 21, at: home, activity: "rest" },
];

function person(
  id: string,
  home: Persona["home"],
  workplace: Persona["workplace"],
  relationships: Persona["relationships"] = [],
): Persona {
  return {
    id,
    name: id,
    job: "tester",
    traits: ["calm"],
    goals: ["pass the test"],
    relationships,
    startingMoney: 100,
    home,
    workplace,
    secrets: [],
    routine: day(home, workplace),
  };
}

export function testConfig(seed = "test"): WorldConfig {
  return {
    seed,
    drivers: [],
    season: 1,
    scenarioId: "test",
    personas: [
      person("mara", "west_homes", "bakery", [{ residentId: "dev", status: "partners", note: "bakery" }]),
      person("dev", "west_homes", "bakery", [{ residentId: "mara", status: "partners", note: "bakery" }]),
      person("priya", "east_homes", "cafe", [{ residentId: "dev", status: "family", note: "brother" }]),
      person("editor", "east_homes", "town_hall"),
      person("broker", "east_homes", "market"),
      person("sam", "west_homes", "park"),
    ],
    businesses: [{ location: "bakery", ownerId: "mara", staff: ["mara", "dev"], shiftsNeeded: 36, open: false }],
  };
}
