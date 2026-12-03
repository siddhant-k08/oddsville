import { describe, expect, it } from "vitest";
import { ensConfig } from "./ens";

const deployment = { parent: "oddsville.eth", registered: true, linked: true, residents: {} };
const env = {
  SEPOLIA_RPC_URL: "https://rpc.example",
  SEPOLIA_DEPLOYER_KEY: "ab".repeat(32),
  ENS_AGENT_SEED: `0x${"11".repeat(32)}`,
  ENS_WRITE: "true",
};

describe("ensConfig", () => {
  it("writes only when asked to and able to", () => {
    expect(ensConfig(env, deployment)).toMatchObject({ rpcUrl: env.SEPOLIA_RPC_URL, signers: { seed: env.ENS_AGENT_SEED, townKey: `0x${env.SEPOLIA_DEPLOYER_KEY}` } });
    for (const patch of [{ ENS_WRITE: "" }, { ENS_AGENT_SEED: "" }, { SEPOLIA_DEPLOYER_KEY: "" }]) {
      expect(ensConfig({ ...env, ...patch }, deployment)?.signers).toBeUndefined();
    }
  });

  it.each([
    ["there is no RPC", { SEPOLIA_RPC_URL: "" }, deployment],
    ["nothing is deployed", {}, undefined],
    ["the name is not registered yet", {}, { ...deployment, registered: false }],
  ])("is off when %s", (_name, patch, deployed) => {
    expect(ensConfig({ ...env, ...patch }, deployed)).toBeUndefined();
  });

  it("refuses a seed that is not 32 bytes", () => {
    expect(() => ensConfig({ ...env, ENS_AGENT_SEED: "0x12" }, deployment)).toThrow();
  });
});
