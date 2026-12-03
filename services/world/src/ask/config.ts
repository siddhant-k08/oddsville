import { assetName, toBaseUnits } from "@oddsville/hedera";
import { z } from "zod";

const AccountId = z.string().regex(/^0\.0\.\d+$/);

const Env = z.object({
  X402_FACILITATOR_URL: z.url(),
  X402_ASSET: z.string(),
  X402_PAY_TO: AccountId,
  ASK_PRICE: z.string(),
  HEDERA_OPERATOR_ID: AccountId,
  DEMO_PAYER_ID: z.union([AccountId, z.literal("")]).optional(),
  DEMO_PAYER_KEY: z.string().optional(),
  DEMO_PAYER_RATE_PER_HOUR: z.coerce.number().int().positive().default(5),
  BROKER_ID: z.union([AccountId, z.literal("")]).optional(),
  BROKER_KEY: z.string().optional(),
  HCS_LEDGER_TOPIC_ID: z.union([AccountId, z.literal("")]).optional(),
});

/** Settings for paid questions, or nothing when no receiver is set. */
export function askConfig(env: Record<string, string | undefined>) {
  if (!env.X402_PAY_TO) return undefined;
  const vars = Env.parse(env);
  const demo =
    vars.DEMO_PAYER_ID && vars.DEMO_PAYER_KEY
      ? { id: vars.DEMO_PAYER_ID, key: vars.DEMO_PAYER_KEY, perHour: vars.DEMO_PAYER_RATE_PER_HOUR }
      : undefined;
  const broker =
    vars.BROKER_ID && vars.BROKER_KEY && vars.HCS_LEDGER_TOPIC_ID
      ? { id: vars.BROKER_ID, key: vars.BROKER_KEY, ledgerTopic: vars.HCS_LEDGER_TOPIC_ID }
      : undefined;
  return {
    facilitatorUrl: vars.X402_FACILITATOR_URL,
    payTo: vars.X402_PAY_TO,
    asset: vars.X402_ASSET,
    amount: toBaseUnits(vars.ASK_PRICE, vars.X402_ASSET),
    priceLabel: `${vars.ASK_PRICE} ${assetName(vars.X402_ASSET)}`,
    // Payments from these are ours, so they never count as revenue.
    ownAccounts: [...(demo ? [demo.id] : []), vars.HEDERA_OPERATOR_ID, ...(broker ? [broker.id] : [])],
    ...(demo ? { demo } : {}),
    ...(broker ? { broker } : {}),
  };
}
