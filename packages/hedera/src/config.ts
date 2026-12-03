import { z } from "zod";

const EntityId = z.string().regex(/^0\.0\.\d+$/);
const optionalId = z.union([EntityId, z.literal("")]).optional();

const Env = z.object({
  HEDERA_OPERATOR_ID: EntityId,
  HEDERA_OPERATOR_KEY: z.string().min(1),
  HCS_WORLD_TOPIC_ID: optionalId,
  HCS_RECEIPTS_TOPIC_ID: optionalId,
  HCS_LEDGER_TOPIC_ID: optionalId,
});

export type TopicIds = { world: string; receipts: string; ledger?: string };

export function hederaConfig(env: Record<string, string | undefined>) {
  const vars = Env.parse(env);
  const topics: Partial<TopicIds> = {};
  if (vars.HCS_WORLD_TOPIC_ID) topics.world = vars.HCS_WORLD_TOPIC_ID;
  if (vars.HCS_RECEIPTS_TOPIC_ID) topics.receipts = vars.HCS_RECEIPTS_TOPIC_ID;
  if (vars.HCS_LEDGER_TOPIC_ID) topics.ledger = vars.HCS_LEDGER_TOPIC_ID;
  return { operatorId: vars.HEDERA_OPERATOR_ID, operatorKey: vars.HEDERA_OPERATOR_KEY, topics };
}

export function requireTopics(topics: Partial<TopicIds>): TopicIds {
  const { world, receipts, ledger } = topics;
  if (!world || !receipts) throw new Error("HCS topic ids are missing: run `pnpm hcs:topics`");
  return { world, receipts, ...(ledger ? { ledger } : {}) };
}
