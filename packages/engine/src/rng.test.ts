import { describe, expect, it } from "vitest";
import { createRng, seedFrom } from "./index";

const draw = (seed: string) => {
  const rng = createRng(seedFrom(seed));
  return Array.from({ length: 50 }, () => rng.int(0, 9));
};

describe("rng", () => {
  it("repeats for the same seed and differs for another", () => {
    expect(draw("a")).toEqual(draw("a"));
    expect(draw("a")).not.toEqual(draw("b"));
  });

  it("stays within bounds", () => {
    expect(draw("c").every((n) => n >= 0 && n <= 9)).toBe(true);
  });

  it("resumes from its saved state", () => {
    const first = createRng(seedFrom("d"));
    first.next();
    const resumed = createRng(first.state);
    expect(resumed.next()).toBe(first.next());
  });
});
