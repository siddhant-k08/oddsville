import { z } from "zod";
import { ResidentId } from "./ids";
import { LocationId, RelationshipStatus } from "./world";

const Text = z.string().trim().min(1);

export const Secret = z.object({
  id: Text,
  about: ResidentId.optional(),
  fact: Text,
});
export type Secret = z.infer<typeof Secret>;

export const RoutineStep = z.object({
  hour: z.number().int().min(0).max(23),
  at: LocationId,
  activity: z.enum(["sleep", "work", "rest", "social"]),
});
export type RoutineStep = z.infer<typeof RoutineStep>;

export const Relationship = z.object({
  residentId: ResidentId,
  status: RelationshipStatus,
  note: Text,
});

export const Persona = z
  .object({
    id: ResidentId,
    name: Text,
    job: Text,
    traits: z.array(Text).min(1),
    goals: z.array(Text).min(1),
    relationships: z.array(Relationship),
    startingMoney: z.number().int().min(0),
    home: LocationId,
    workplace: LocationId,
    secrets: z.array(Secret),
    routine: z.array(RoutineStep).min(1),
  })
  .superRefine((persona, ctx) => {
    if (persona.relationships.some((r) => r.residentId === persona.id)) {
      ctx.addIssue({ code: "custom", path: ["relationships"], message: "relationship with self" });
    }
    if (new Set(persona.secrets.map((s) => s.id)).size !== persona.secrets.length) {
      ctx.addIssue({ code: "custom", path: ["secrets"], message: "duplicate secret id" });
    }
    const ordered = persona.routine.every((step, i) => step.hour > (persona.routine[i - 1]?.hour ?? -1));
    if (!ordered) {
      ctx.addIssue({ code: "custom", path: ["routine"], message: "hours must increase" });
    }
  });
export type Persona = z.infer<typeof Persona>;
