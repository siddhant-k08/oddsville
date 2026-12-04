import { readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";

const Address = z.string().regex(/^0x[0-9a-fA-F]{40}$/) as unknown as z.ZodType<`0x${string}`>;

/** The town's own markets on Hedera's EVM: its dollar, the MarketBook and the share pool. Public, so it is committed. */
export const HederaDeployment = z.object({ chainId: z.literal(296), odd: Address.optional(), book: Address.optional(), pool: Address.optional() });
export type HederaDeployment = z.infer<typeof HederaDeployment>;

const FILE = new URL("../deployment.hedera.json", import.meta.url);

export function loadHederaDeployment(): HederaDeployment {
  try {
    return HederaDeployment.parse(JSON.parse(readFileSync(FILE, "utf8")));
  } catch {
    return { chainId: 296 };
  }
}

export const saveHederaDeployment = (deployment: HederaDeployment) => writeFileSync(FILE, `${JSON.stringify(deployment, null, 2)}\n`);
