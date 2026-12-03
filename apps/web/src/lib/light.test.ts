import { describe, expect, it } from "vitest";
import { daylight, mix } from "./light";

describe("daylight", () => {
  it("is full by day, none at night, and in between at dawn and dusk", () => {
    expect(daylight(12 * 60)).toBe(1);
    expect(daylight(2 * 60)).toBe(0);
    expect(daylight(22 * 60)).toBe(0);
    expect(daylight(6 * 60 + 15)).toBeCloseTo(0.5);
    expect(daylight(19 * 60 + 15)).toBeCloseTo(0.5);
  });

  it("never jumps between neighbouring minutes", () => {
    for (let m = 1; m < 1440; m++) expect(Math.abs(daylight(m) - daylight(m - 1))).toBeLessThan(0.05);
  });
});

describe("mix", () => {
  it("blends colours channel by channel", () => {
    expect(mix("#000000", "#ffffff", 0.5)).toBe("#808080");
    expect(mix("#ff0000", "#0000ff", 0)).toBe("#ff0000");
    expect(mix("#ff0000", "#0000ff", 1)).toBe("#0000ff");
  });
});
