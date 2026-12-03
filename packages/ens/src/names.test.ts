import { decodeFunctionData, hexToString } from "viem";
import { describe, expect, it } from "vitest";
import { resolverAbi } from "./contracts";
import { agentKey, dnsName, textSetter } from "./names";

describe("names", () => {
  it("writes a name the way ENSv2 setters take it", () => {
    expect(hexToString(dnsName("mara.oddsville.eth"))).toBe("\u0004mara\u0009oddsville\u0003eth\u0000");
  });

  it("describes permission to set one text key", () => {
    const { functionName, args } = decodeFunctionData({ abi: resolverAbi, data: textSetter("oddsville.mood") });
    expect(functionName).toBe("setText");
    expect(args).toEqual(["0x", "oddsville.mood", ""]);
  });

  it("derives a stable wallet key for each resident from one secret", () => {
    const seed = `0x${"11".repeat(32)}` as const;
    expect(agentKey(seed, "mara")).toMatch(/^0x[0-9a-f]{64}$/);
    expect(agentKey(seed, "mara")).toBe(agentKey(seed, "mara"));
    expect(agentKey(seed, "mara")).not.toBe(agentKey(seed, "dev"));
    expect(agentKey(`0x${"22".repeat(32)}`, "mara")).not.toBe(agentKey(seed, "mara"));
  });
});
