import { createWorld, heroScenario, type World } from "@oddsville/engine";

export const heroWorld = (): World => createWorld(heroScenario().config);

export function at(world: World, minute: number, day = 1): World {
  return { ...world, clock: { ...world.clock, day, minute } };
}
