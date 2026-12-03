/** Things that happen to the town from outside a tick, such as a visitor paying for an answer. */
import { emit, type Context } from "./context";
import { createRng } from "./rng";
import { findResident, type World } from "./state";

export function recordPaidAnswer(
  world: World,
  answer: { residentId: string; questionId: string; commitment: string },
) {
  const draft = structuredClone(world);
  if (!findResident(draft, answer.residentId)) throw new Error(`no resident ${answer.residentId}`);
  const ctx: Context = { world: draft, rng: createRng(draft.rng), events: [], effects: [], rejected: [] };
  emit(ctx, { type: "paid_answer", ...answer });
  return { world: draft, events: ctx.events };
}
