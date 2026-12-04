import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";

const Address = z.templateLiteral(["0x", z.string().regex(/^[0-9a-fA-F]{40}$/)]);

/** What `pnpm ens:setup` has put on Sepolia. All of it is public. */
export const Deployment = z.object({
  parent: z.string(),
  userRegistry: Address.optional(),
  parentResolver: Address.optional(),
  commitment: z.object({ secret: z.string() }).optional(),
  registered: z.boolean().default(false),
  linked: z.boolean().default(false),
  residents: z
    .record(
      z.string(),
      z.object({
        wallet: Address,
        resolver: Address.optional(),
        subname: z.boolean().default(false),
        granted: z.boolean().default(false),
        /** A newcomer who left town: their records say so and are no longer kept. */
        movedAway: z.boolean().optional(),
      }),
    )
    .default({}),
});
export type Deployment = z.infer<typeof Deployment>;

const FILE = new URL("../deployment.sepolia.json", import.meta.url);

export function loadDeployment(): Deployment | undefined {
  return existsSync(FILE) ? Deployment.parse(JSON.parse(readFileSync(FILE, "utf8"))) : undefined;
}

export function saveDeployment(deployment: Deployment): void {
  writeFileSync(FILE, `${JSON.stringify(deployment, null, 2)}\n`);
}
