import { describe, expect, it } from "vitest";
import { hederaConfig } from "./config";
import { setEnvValue } from "./env-file";
import { hashscanTopic, hashscanTransaction } from "./links";

describe("hederaConfig", () => {
  const env = { HEDERA_OPERATOR_ID: "0.0.123", HEDERA_OPERATOR_KEY: "0xabc", HCS_WORLD_TOPIC_ID: "", HCS_RECEIPTS_TOPIC_ID: "" };

  it("reads the operator and leaves missing topics out", () => {
    expect(hederaConfig(env)).toEqual({ operatorId: "0.0.123", operatorKey: "0xabc", topics: {} });
  });

  it("reads both topics once they exist", () => {
    const config = hederaConfig({ ...env, HCS_WORLD_TOPIC_ID: "0.0.1", HCS_RECEIPTS_TOPIC_ID: "0.0.2" });
    expect(config.topics).toEqual({ world: "0.0.1", receipts: "0.0.2" });
  });

  it.each<[string, Record<string, string>]>([
    ["no operator", { HEDERA_OPERATOR_ID: "" }],
    ["a malformed account id", { HEDERA_OPERATOR_ID: "123" }],
    ["a malformed topic id", { HCS_WORLD_TOPIC_ID: "topic" }],
  ])("refuses %s", (_name, patch) => {
    expect(() => hederaConfig({ ...env, ...patch })).toThrow();
  });
});

describe("setEnvValue", () => {
  const file = "# note\nA=1\nHCS_WORLD_TOPIC_ID=\nB=2\n";

  it("changes only the named line", () => {
    expect(setEnvValue(file, "HCS_WORLD_TOPIC_ID", "0.0.9")).toBe("# note\nA=1\nHCS_WORLD_TOPIC_ID=0.0.9\nB=2\n");
  });

  it("appends a key the file does not have", () => {
    expect(setEnvValue("A=1\n", "C", "3")).toBe("A=1\nC=3\n");
  });
});

describe("hashscan links", () => {
  it("points at testnet", () => {
    expect(hashscanTransaction("1.000000002")).toBe("https://hashscan.io/testnet/transaction/1.000000002");
    expect(hashscanTopic("0.0.7")).toBe("https://hashscan.io/testnet/topic/0.0.7");
  });
});
