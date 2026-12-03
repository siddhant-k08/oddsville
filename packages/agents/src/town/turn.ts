import type { Decisions, World } from "@oddsville/engine";
import { TownAction } from "@oddsville/shared";
import { z } from "zod";
import type { Llm, LlmFailure } from "../llm/client";
import { toModelSchema } from "../llm/schema";
import { plainText } from "../text";
import type { AgentsState } from "./mind";
import { buildTownPrompt } from "./prompt";

/** What the model is asked for: one entry for each resident, or some models answer for only one. */
const modelSchema = (ids: string[]) =>
  toModelSchema(
    z.object({ actions: z.array(z.object({ residentId: z.enum(ids), action: TownAction })).length(ids.length) }),
  );
/** What is accepted: each action is checked on its own, so one bad entry cannot void the batch. */
const Reply = z.object({ actions: z.array(z.object({ residentId: z.string(), action: z.unknown() })) });

export type Turn =
  | { ok: true; model: string; decisions: Decisions }
  | { ok: false; reason: LlmFailure; decisions: Decisions };

function toAction(raw: unknown): TownAction {
  const spoken =
    typeof raw === "object" && raw !== null && "text" in raw && typeof raw.text === "string"
      ? { ...raw, text: plainText(raw.text) }
      : raw;
  const parsed = TownAction.safeParse(spoken);
  return parsed.success ? parsed.data : { type: "idle" };
}

/** One call to the routine tier for all the residents thinking now. */
export async function townTurn(
  llm: Llm,
  world: World,
  state: AgentsState,
  ids: string[],
  odds: Record<string, number> = {},
): Promise<Turn> {
  const result = await llm.generate({
    tier: "routine",
    ...buildTownPrompt(world, state, ids, odds),
    jsonSchema: modelSchema(ids),
    parse: Reply,
  });
  if (!result.ok) return { ok: false, reason: result.reason, decisions: {} };

  const decisions: Decisions = {};
  for (const { residentId, action } of result.data.actions) {
    if (ids.includes(residentId) && !(residentId in decisions)) decisions[residentId] = toAction(action);
  }
  return { ok: true, model: result.model, decisions };
}
