import { encodeErrorResult } from "viem";
import { describe, expect, it } from "vitest";
import { revertAbi } from "./contracts";
import { describeRevert } from "./venue";

describe("describeRevert", () => {
  it("unwraps the PoolManager's wrapper to the hook's own error", () => {
    const poolId = `0x${"ab".repeat(32)}` as const;
    const reason = encodeErrorResult({ abi: revertAbi, errorName: "MarketClosed", args: [poolId] });
    const data = encodeErrorResult({
      abi: revertAbi,
      errorName: "WrappedError",
      args: ["0x0000000000000000000000000000000000002080", "0x575e24b4", reason, "0xa9e35b2f"],
    });
    const error = Object.assign(new Error("execution reverted"), { cause: { cause: { data } } });
    expect(describeRevert(error)).toBe(`MarketClosed(${poolId})`);
  });

  it("falls back to the message when there is no revert data", () => {
    expect(describeRevert(new Error("nonce too low\nmore"))).toBe("nonce too low");
  });
});
