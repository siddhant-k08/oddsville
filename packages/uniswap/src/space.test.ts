import { describe, expect, it } from "vitest";
import { spaceSeed, walletSpace } from "./space";

const seed = `0x${"11".repeat(32)}` as const;

describe("wallet spaces", () => {
  it("keeps the deployed town on the plain seed", () => {
    expect(walletSpace({ RENDER: "true" })).toBeUndefined();
    expect(spaceSeed(seed, undefined)).toBe(seed);
  });

  it("puts a local run in its own space unless told otherwise", () => {
    expect(walletSpace({})).toBe("local");
    expect(walletSpace({ WALLET_SPACE: "rehearsal" })).toBe("rehearsal");
    expect(walletSpace({ RENDER: "true", WALLET_SPACE: "x" })).toBe("x");
  });

  it("gives each space different wallets", () => {
    const local = spaceSeed(seed, "local");
    expect(local).not.toBe(seed);
    expect(local).toMatch(/^0x[0-9a-f]{64}$/);
    expect(spaceSeed(seed, "local")).toBe(local);
    expect(spaceSeed(seed, "other")).not.toBe(local);
  });
});
