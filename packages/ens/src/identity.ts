import { readFileSync, writeFileSync } from "node:fs";
import type { Hex } from "viem";
import { z } from "zod";

/**
 * Agent identity beyond ENS records: each founding resident's entry in the ERC-8004 Identity Registry on Hedera
 * testnet, the files that entry points to, and the ENS records that link the name back to it (ENSIP-25 and 26).
 * Sources, read 2026-12-05: https://eips.ethereum.org/EIPS/eip-8004 (Draft), https://docs.ens.domains/ensip/25/ ,
 * https://docs.ens.domains/ensip/26/ , https://a2a-protocol.org/latest/specification/ (1.0.0).
 */
export const HEDERA_CHAIN_ID = 296;
/** The ERC-8004 Identity Registry on Hedera testnet (code checked on chain 2026-12-01). */
export const IDENTITY_REGISTRY = "0x8004A818BFB912233c491871b3d84c89A494BD9e";

const FILE = new URL("../agents.hedera.json", import.meta.url);
export const AgentIds = z.record(z.string(), z.number().int().min(0));
export type AgentIds = z.infer<typeof AgentIds>;

export function loadAgentIds(): AgentIds {
  try {
    return AgentIds.parse(JSON.parse(readFileSync(FILE, "utf8")));
  } catch {
    return {};
  }
}
export const saveAgentIds = (ids: AgentIds) => writeFileSync(FILE, `${JSON.stringify(ids, null, 2)}\n`);

/** An EVM contract as an ERC-7930 interoperable address: version 1, namespace eip155, chain id, 20 byte address. */
export function interoperableAddress(chainId: number, address: string): Hex {
  const chain = chainId.toString(16);
  const reference = chain.length % 2 ? `0${chain}` : chain;
  const length = (reference.length / 2).toString(16).padStart(2, "0");
  return `0x00010000${length}${reference}14${address.slice(2).toLowerCase()}`;
}

/** ENSIP-25: the record on a name that vouches for a registry entry. Any non-empty value; "1" by convention. */
export const registrationKey = (agentId: number) => `agent-registration[${interoperableAddress(HEDERA_CHAIN_ID, IDENTITY_REGISTRY)}][${agentId}]`;
export const PAYMENT = "oddsville.payment";
export const A2A_ENDPOINT = "agent-endpoint[a2a]";

export type AgentFacts = {
  id: string;
  name: string;
  job: string;
  ensName: string;
  /** The town's public address, without a trailing slash. */
  base: string;
  account: string;
  asset: string;
  price: string;
  agentId?: number | undefined;
};

/** The founding residents' portraits, as the web app draws them. */
const PORTRAITS: Record<string, string> = {
  mara: "character-female-b",
  dev: "character-male-f",
  priya: "character-female-c",
  wren: "character-female-d",
  juno: "character-male-e",
  hollis: "character-male-b",
};
const portrait = (a: AgentFacts) => `${a.base}/kit/portraits/${PORTRAITS[a.id] ?? "character-male-b"}.png`;

export const registrationUrl = (base: string, id: string) => `${base}/agents/${id}/registration.json`;
export const cardUrl = (base: string, id: string) => `${base}/agents/${id}/agent-card.json`;
const PAY_GUIDE = "https://github.com/siddhant-k08/oddsville/blob/main/PAY.md";

const describe = (a: AgentFacts) =>
  `${a.name}, ${a.job}, an AI resident of Oddsville. Sells answers and money-back tips over x402 on Hedera testnet, paid to their own account ${a.account}.`;

/** The ERC-8004 registration file the registry entry points to. */
export const registrationFile = (a: AgentFacts) => ({
  type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1",
  name: a.name,
  description: describe(a),
  image: portrait(a),
  services: [
    { name: "ENS", endpoint: a.ensName },
    { name: "web", endpoint: `${a.base}/residents/${a.id}/ask` },
    { name: "A2A", endpoint: cardUrl(a.base, a.id), version: "1.0" },
  ],
  x402Support: true,
  active: true,
  registrations: a.agentId === undefined ? [] : [{ agentId: a.agentId, agentRegistry: `eip155:${HEDERA_CHAIN_ID}:${IDENTITY_REGISTRY}` }],
});

/**
 * An A2A agent card. The residents are not A2A protocol servers: their one interface is plain HTTP paid with x402,
 * declared as a custom binding that points to the guide, so no client mistakes it for JSON-RPC or gRPC.
 */
export const agentCard = (a: AgentFacts) => ({
  name: a.name,
  description: describe(a),
  supportedInterfaces: [{ url: `${a.base}/residents/${a.id}/ask`, protocolBinding: PAY_GUIDE, protocolVersion: "1.0" }],
  version: "2.0.0",
  documentationUrl: PAY_GUIDE,
  iconUrl: portrait(a),
  capabilities: {},
  defaultInputModes: ["application/json"],
  defaultOutputModes: ["application/json"],
  skills: [
    {
      id: "paid-question",
      name: "Paid question",
      description: `POST ${a.base}/residents/${a.id}/ask with {"question"}. Costs ${a.price}. May tell the truth, lie or refuse; the answer is sealed on Hedera first.`,
      tags: ["x402", "hedera", "information"],
    },
    {
      id: "money-back-tip",
      name: "Money-back tip",
      description: `POST ${a.base}/residents/${a.id}/tips/{marketId}. A sealed YES or NO call on an open market for ${a.price}; refunded if wrong.`,
      tags: ["x402", "hedera", "prediction-market"],
    },
  ],
});

/** What the resident wants to be paid in, and where: one JSON text record. */
export const paymentPreference = (a: Pick<AgentFacts, "account" | "asset">) =>
  JSON.stringify({ protocol: "x402", chain: "hedera:testnet", asset: a.asset, symbol: "USDC", account: a.account });
