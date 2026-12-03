import { asKey, type Deployment } from "@oddsville/ens";
import { z } from "zod";

const Seed = z.templateLiteral(["0x", z.string().regex(/^[0-9a-fA-F]{64}$/)]);

/**
 * ENS settings, or nothing when it cannot be used. A town reads records whenever it can, and
 * writes them only with ENS_WRITE=true, so that two towns never fight over the same names.
 */
export function ensConfig(env: Record<string, string | undefined>, deployment: Deployment | undefined) {
  const rpcUrl = env.SEPOLIA_RPC_URL;
  if (!rpcUrl || !deployment?.registered) return undefined;
  const { ENS_WRITE: write, ENS_AGENT_SEED: seed, SEPOLIA_DEPLOYER_KEY: townKey } = env;
  const signers = write === "true" && seed && townKey ? { seed: Seed.parse(seed), townKey: asKey(townKey) } : undefined;
  return { rpcUrl, deployment, ...(signers ? { signers } : {}) };
}
