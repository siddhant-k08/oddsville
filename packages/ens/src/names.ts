import { privateKeyToAccount } from "viem/accounts";
import { bytesToHex, encodeFunctionData, encodePacked, keccak256, type Hex } from "viem";
import { normalize, packetToBytes } from "viem/ens";
import { resolverAbi } from "./contracts";

/** ENSv2 resolver setters take the DNS-encoded name rather than a namehash. */
export const dnsName = (name: string): Hex => bytesToHex(packetToBytes(normalize(name)));

/** What a permission to set one text key is described by. Only the selector and key matter. */
export const textSetter = (key: string): Hex =>
  encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: ["0x", key, ""] });

/** Each resident signs with their own wallet, all derived from one secret that has to be kept. */
export const agentKey = (seed: Hex, residentId: string): Hex =>
  keccak256(encodePacked(["bytes32", "string"], [seed, `resident:${residentId}`]));

/** The address of a resident's wallet: on their ENS name, and the EVM alias of their Hedera account. */
export const agentAddress = (seed: Hex, residentId: string): Hex => privateKeyToAccount(agentKey(seed, residentId)).address;
