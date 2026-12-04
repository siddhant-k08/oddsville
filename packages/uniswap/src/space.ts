import { encodePacked, keccak256, type Hex } from "viem";

/**
 * Which set of trading wallets a run uses. The deployed town (Render sets RENDER) uses the plain seed;
 * any other run gets its own space, so a local town never trades with or mints to the live town's wallets.
 */
export function walletSpace(env: Record<string, string | undefined>): string | undefined {
  const named = env.WALLET_SPACE?.trim();
  if (named) return named;
  return env.RENDER === "true" ? undefined : "local";
}

/** The seed for a space: the plain seed for the deployed town, a derived one for any other. */
export const spaceSeed = (seed: Hex, space: string | undefined): Hex =>
  space ? keccak256(encodePacked(["bytes32", "string"], [seed, `space:${space}`])) : seed;
