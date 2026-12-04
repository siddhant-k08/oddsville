import { AnswerMode, Persona, ResidentId } from "@oddsville/shared";
import { z } from "zod";
import heroFile from "../../../scenarios/hero-bakery.json" with { type: "json" };
import dev from "../../../scenarios/personas/dev.json" with { type: "json" };
import hollis from "../../../scenarios/personas/hollis.json" with { type: "json" };
import juno from "../../../scenarios/personas/juno.json" with { type: "json" };
import mara from "../../../scenarios/personas/mara.json" with { type: "json" };
import priya from "../../../scenarios/personas/priya.json" with { type: "json" };
import wren from "../../../scenarios/personas/wren.json" with { type: "json" };
import { Driver } from "./drivers";
import { BusinessConfig, type WorldConfig } from "./state";

/** A seeded beat: how a resident must answer one of the paid questions put to them. Disclosed publicly. */
export const ScriptedAnswer = z.object({
  residentId: ResidentId,
  /** 1 is the first paid question this resident ever receives. */
  paidQuestion: z.number().int().min(1),
  mode: AnswerMode,
  secretId: z.string().min(1),
  brief: z.string().min(1),
});
export type ScriptedAnswer = z.infer<typeof ScriptedAnswer>;

export const Scenario = z.object({
  id: z.string().min(1),
  seed: z.string().min(1),
  /** Which run of this scenario the town is; announced on HCS when a fresh town starts. */
  season: z.number().int().min(1).default(1),
  gazetteId: ResidentId,
  brokerId: ResidentId,
  businesses: z.array(BusinessConfig),
  scriptedAnswers: z.array(ScriptedAnswer),
  /** What moves the stories besides the residents' choices. Disclosed publicly. */
  drivers: z.array(Driver).default([]),
  /** The first market the Gazette opens: whether this resident's business opens, at simulated odds. Disclosed publicly. */
  openingMarket: z.object({ residentId: ResidentId, headline: z.string().min(1) }).optional(),
});
export type Scenario = z.infer<typeof Scenario>;

/** Validates a scenario against the people who live in the town. */
export function parseScenario(raw: unknown, personas: Persona[]): Scenario {
  const scenario = Scenario.parse(raw);
  const persona = (id: string) => {
    const found = personas.find((p) => p.id === id);
    if (!found) throw new Error(`scenario names unknown resident ${id}`);
    return found;
  };
  persona(scenario.gazetteId);
  persona(scenario.brokerId);
  for (const driver of scenario.drivers) if (driver.kind === "leave") persona(driver.residentId);
  for (const script of scenario.scriptedAnswers) {
    if (!persona(script.residentId).secrets.some((s) => s.id === script.secretId)) {
      throw new Error(`${script.residentId} has no secret ${script.secretId}`);
    }
  }
  const opening = scenario.openingMarket;
  if (opening && !scenario.businesses.some((b) => b.ownerId === opening.residentId)) {
    throw new Error(`${opening.residentId} has no business for the opening market`);
  }
  return scenario;
}

/** The script for a resident's next paid question, if the scenario has one. */
export function scriptedAnswer(scenario: Scenario, residentId: string, answeredBefore: number) {
  return scenario.scriptedAnswers.find(
    (s) => s.residentId === residentId && s.paidQuestion === answeredBefore + 1,
  );
}

export function heroScenario(seed?: string): { scenario: Scenario; config: WorldConfig } {
  const personas = [mara, dev, priya, wren, juno, hollis].map((p) => Persona.parse(p));
  const scenario = parseScenario(heroFile, personas);
  return {
    scenario,
    config: {
      seed: seed ?? scenario.seed,
      personas,
      businesses: scenario.businesses,
      drivers: scenario.drivers,
      season: scenario.season,
      scenarioId: scenario.id,
    },
  };
}
