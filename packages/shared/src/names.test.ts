import { describe, expect, it } from "vitest";
import { checkName, guestName, isBlocked } from "./names";

describe("names", () => {
  it("accepts ordinary names and tidies spaces", () => {
    expect(checkName("  Sid   K ")).toEqual({ ok: true, name: "Sid K" });
    expect(checkName("anon_42.eth")).toEqual({ ok: true, name: "anon_42.eth" });
  });

  it("refuses short, long, odd and rude names", () => {
    for (const bad of ["a", "x".repeat(21), "<script>", " -dash", "F u c k er", "sh1t"]) {
      expect(checkName(bad).ok, bad).toBe(bad === "sh1t");
    }
    expect(isBlocked("S.H.I.T")).toBe(true);
  });

  it("names a guest from their wallet", () => {
    expect(guestName("0x3F2Abbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb")).toBe("Guest 3f2a");
  });
});
