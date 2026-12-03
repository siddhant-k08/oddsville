import { describe, expect, it } from "vitest";
import { askConfig } from "./config";

const env = {
  X402_FACILITATOR_URL: "https://api.testnet.blocky402.com",
  X402_ASSET: "0.0.429274",
  X402_PAY_TO: "0.0.100",
  ASK_PRICE: "0.10",
  DEMO_PAYER_ID: "0.0.200",
  DEMO_PAYER_KEY: "0xabc",
  DEMO_PAYER_RATE_PER_HOUR: "5",
  HEDERA_OPERATOR_ID: "0.0.100",
};

describe("askConfig", () => {
  it("prices the question in the asset's units and knows our own accounts", () => {
    expect(askConfig(env)).toEqual({
      facilitatorUrl: env.X402_FACILITATOR_URL,
      payTo: "0.0.100",
      asset: "0.0.429274",
      amount: "100000",
      priceLabel: "0.10 USDC",
      ownAccounts: ["0.0.200", "0.0.100"],
      demo: { id: "0.0.200", key: "0xabc", perHour: 5 },
    });
  });

  it("turns paid questions off without a receiver", () => {
    expect(askConfig({ ...env, X402_PAY_TO: "" })).toBeUndefined();
  });

  it("runs without a demo payer", () => {
    expect(askConfig({ ...env, DEMO_PAYER_ID: "", DEMO_PAYER_KEY: "" })?.demo).toBeUndefined();
  });

  it.each<[string, Record<string, string>]>([
    ["a bad receiver", { X402_PAY_TO: "me" }],
    ["a bad price", { ASK_PRICE: "free" }],
    ["an unknown asset", { X402_ASSET: "0.0.1" }],
  ])("refuses %s", (_name, patch) => {
    expect(() => askConfig({ ...env, ...patch })).toThrow();
  });
});
