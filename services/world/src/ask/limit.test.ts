import { describe, expect, it } from "vitest";
import { createRateLimit } from "./limit";

describe("createRateLimit", () => {
  it("holds each visitor and everyone together to an hourly count", () => {
    let time = 0;
    const allow = createRateLimit({ perVisitor: 2, overall: 3, windowMs: 1000, now: () => time });
    expect([allow("a"), allow("a"), allow("a")]).toEqual([true, true, false]);
    expect(allow("b")).toBe(true);
    expect(allow("c")).toBe(false);
    time = 1001;
    expect(allow("a")).toBe(true);
  });
});
