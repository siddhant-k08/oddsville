import { encodeFunctionData, type Hex } from "viem";
import { resolverAbi } from "./contracts";
import type { Deployment } from "./deployment";
import { dnsName } from "./names";

/** The record on the town's own name that lists its agents, so anyone holding only `oddsville.eth` can find them. */
export const DIRECTORY = "oddsville.residents";

/** Every resident with a live name, in a stable order. Those who moved away are left out. */
export const directoryOf = (deployment: Deployment): string[] =>
  Object.entries(deployment.residents)
    .filter(([, entry]) => entry.subname && entry.granted && !entry.movedAway)
    .map(([id]) => id);

export const directoryCall = (deployment: Deployment): Hex =>
  encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: [dnsName(deployment.parent), DIRECTORY, JSON.stringify(directoryOf(deployment))] });
