/** Live check: one town turn against every model in the chains. Uses a few free-tier requests. */
import { heroScenario, createWorld, tick } from "@oddsville/engine";
import { createLlm } from "./llm/client";
import { llmFromEnv } from "./llm/config";
import type { Tier } from "./llm/types";
import { createAgentsState, observe } from "./town/mind";
import { dueResidents } from "./town/triggers";
import { townTurn } from "./town/turn";

const MORNING_TICKS = 24; // 06:00 to 10:00, so people are up and at work

let world = createWorld(heroScenario().config);
let state = createAgentsState(world);
for (let i = 0; i < MORNING_TICKS; i++) {
  const result = tick(world, {});
  world = result.world;
  state = observe(state, world, result.events);
}
const due = dueResidents(world, state);
const { config, provider, budget } = llmFromEnv(process.env);
const models = [...new Set(Object.values(config.chains).flat())];

let failures = 0;
for (const model of models) {
  const one: Record<Tier, string[]> = { routine: [model], important: [model] };
  const llm = createLlm({ chains: one, provider, budget, log: (m) => console.log(`  ${m}`) });
  const started = Date.now();
  const turn = await townTurn(llm, world, state, due);
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  console.log(`${model}: ${turn.ok ? "ok" : turn.reason} in ${seconds}s`);
  if (!turn.ok) failures++;
  for (const [id, action] of Object.entries(turn.decisions)) console.log(`  ${id} ${JSON.stringify(action)}`);
}

const chain = llmFromEnv(process.env, { log: (m) => console.log(`  ${m}`) });
const turn = await townTurn(chain.llm, world, state, due);
console.log(`routine chain: ${turn.ok ? `ok via ${turn.model}` : turn.reason}`);
const applied = tick(world, turn.decisions);
console.log(`engine refused: ${JSON.stringify(applied.rejected)}`);
console.log(`models that failed: ${failures} of ${models.length}`);
process.exit(turn.ok ? 0 : 1);
