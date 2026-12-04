import { activeStep, type World } from "@oddsville/engine";
import type { AgentsState } from "./mind";

export const MAX_PER_TURN = 4;

/**
 * Who should think now. Only on the hour and half hour: everyone awake checks in once an hour
 * (half the town on :00, half on :30), and anyone with something to react to goes first.
 */
export function dueResidents(world: World, state: AgentsState): string[] {
  const { minute } = world.clock;
  if (minute % 30 !== 0) return [];
  const slot = minute % 60 === 0 ? 0 : 1;
  const awake = world.residents
    .map((resident, index) => ({ resident, index }))
    .filter(({ resident }) => activeStep(resident.persona.routine, minute).activity !== "sleep");
  const urgent = awake.filter(({ resident }) => state.minds[resident.persona.id]?.urgent);
  // Newcomers think half as often as the founding residents unless something happens to them.
  const evenHour = Math.floor(minute / 60) % 2 === 0;
  const scheduled = awake.filter((a) => a.index % 2 === slot && !urgent.includes(a) && (!a.resident.newcomer || evenHour));
  return [...urgent, ...scheduled].slice(0, MAX_PER_TURN).map((a) => a.resident.persona.id);
}
