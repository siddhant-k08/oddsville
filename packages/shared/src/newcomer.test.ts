import { describe, expect, it } from "vitest";
import { checkNewcomerName, checkPersonality, MoveIn } from "./newcomer";

describe("newcomer checks", () => {
  it("takes 2 to 12 letters as a name, and makes it the id", () => {
    expect(checkNewcomerName(" aDA ")).toEqual({ ok: true, value: { name: "Ada", id: "ada" } });
    for (const bad of ["A", "Ada Lovelace", "ada1", "abcdefghijklm", "Fuckface"]) expect(checkNewcomerName(bad).ok).toBe(false);
  });

  it("keeps the personality to one plain line, without quotes that could break a prompt", () => {
    expect(checkPersonality('  a "retired"\n sailor `who`  lies ')).toEqual({ ok: true, value: "a retired sailor who lies" });
    expect(checkPersonality("hi").ok).toBe(false);
    expect(checkPersonality("x".repeat(101)).ok).toBe(false);
  });

  it("only offers the listed jobs and looks", () => {
    expect(MoveIn.safeParse({ name: "Ada", job: "barista", personality: "kind", look: "character-male-a" }).success).toBe(true);
    expect(MoveIn.safeParse({ name: "Ada", job: "mayor", personality: "kind", look: "character-male-a" }).success).toBe(false);
    expect(MoveIn.safeParse({ name: "Ada", job: "barista", personality: "kind", look: "character-male-b" }).success).toBe(false);
  });
});
