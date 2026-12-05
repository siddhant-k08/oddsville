import { readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";

const Address = z.string().regex(/^0x[0-9a-fA-F]{40}$/) as unknown as z.ZodType<`0x${string}`>;

/** What the setup put on Sepolia once: the town dollar and the hook. Public, so it is committed. */
export const Deployment = z.object({
  chainId: z.literal(11155111),
  odd: Address.optional(),
  hook: Address.optional(),
  /** MarketBook: collateral, settlement and redemption for every market. */
  book: Address.optional(),
  salt: z.string().optional(),
  /** Hooks used before this one; their pools keep trading behind them. */
  previousHooks: z.array(Address).optional(),
  /** Whether the current hook has the Insider Gate. */
  insiderGate: z.boolean().optional(),
  /** Season 1 contracts, kept for the README's proof table. */
  season1: z.object({ odd: Address, hook: Address }).optional(),
});
export type Deployment = z.infer<typeof Deployment>;

const FILE = new URL("../deployment.sepolia.json", import.meta.url);

export function loadDeployment(): Deployment {
  try {
    return Deployment.parse(JSON.parse(readFileSync(FILE, "utf8")));
  } catch {
    return { chainId: 11155111 };
  }
}

export function saveDeployment(deployment: Deployment) {
  writeFileSync(FILE, `${JSON.stringify(Deployment.parse(deployment), null, 2)}\n`);
}
