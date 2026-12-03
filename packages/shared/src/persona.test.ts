import { describe, expect, it } from "vitest";
import { Persona } from "./index";

const dev = {
  id: "dev",
  name: "Dev",
  job: "Baker",
  traits: ["warm", "evasive"],
  goals: ["Leave for the city without hurting Mara"],
  relationships: [{ residentId: "mara", status: "partners", note: "Runs the bakery with her" }],
  startingMoney: 120,
  home: "west_homes",
  workplace: "bakery",
  secrets: [{ id: "city-job", fact: "Applied for a job in the city." }],
  routine: [
    { hour: 0, at: "west_homes", activity: "sleep" },
    { hour: 7, at: "bakery", activity: "work" },
  ],
};

describe("Persona", () => {
  it("accepts a full persona", () => {
    expect(Persona.parse(dev)).toEqual(dev);
  });

  it.each<[string, object]>([
    ["negative money", { startingMoney: -1 }],
    ["unknown home", { home: "castle" }],
    ["no routine", { routine: [] }],
    ["routine hour out of range", { routine: [{ hour: 24, at: "park", activity: "rest" }] }],
    ["routine hours out of order", { routine: [dev.routine[1], dev.routine[0]] }],
    ["duplicate secret ids", { secrets: [dev.secrets[0], dev.secrets[0]] }],
    ["relationship with self", { relationships: [{ residentId: "dev", status: "friends", note: "Me" }] }],
    ["id that cannot be an ENS label", { id: "Dev.eth" }],
  ])("rejects %s", (_name, patch) => {
    expect(Persona.safeParse({ ...dev, ...patch }).success).toBe(false);
  });
});
