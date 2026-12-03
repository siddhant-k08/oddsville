import { describe, expect, it } from "vitest";
import { createBudget } from "./budget";

const limits = { a: { rpm: 2, tpm: 1000, rpd: 5 }, b: { rpm: 100, tpm: 1_000_000, rpd: 5 } };
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

describe("budget", () => {
  it("holds requests per minute", () => {
    const budget = createBudget(limits);
    budget.record("a", 10, 0);
    budget.record("a", 10, 1);
    expect(budget.canUse("a", 10, 2)).toBe(false);
    expect(budget.canUse("a", 10, MINUTE + 2)).toBe(true);
  });

  it("holds tokens per minute", () => {
    const budget = createBudget(limits);
    budget.record("a", 900, 0);
    expect(budget.canUse("a", 200, 1)).toBe(false);
    expect(budget.canUse("a", 50, 1)).toBe(true);
  });

  it("counts requests over a rolling day", () => {
    const budget = createBudget(limits);
    for (let i = 0; i < 5; i++) budget.record("b", 1, i * MINUTE);
    expect(budget.hasDailyRoom("b", 10 * MINUTE)).toBe(false);
    expect(budget.hasDailyRoom("b", DAY + 1)).toBe(true);
  });

  it("rests a model that asked to be left alone", () => {
    const budget = createBudget(limits);
    budget.rest("b", 5000);
    expect(budget.canUse("b", 1, 4999)).toBe(false);
    expect(budget.hasDailyRoom("b", 4999)).toBe(true);
    expect(budget.canUse("b", 1, 5000)).toBe(true);
  });

  it("measures how much of the day's allowance is gone", () => {
    const budget = createBudget(limits);
    for (let i = 0; i < 4; i++) budget.record("b", 1, i);
    expect(budget.pressure(["a", "b"], 10)).toBeCloseTo(0.4);
  });

  it("carries today's usage over a restart", () => {
    const budget = createBudget(limits);
    for (let i = 0; i < 5; i++) budget.record("b", 1, i);
    const restored = createBudget(limits, JSON.parse(JSON.stringify(budget.snapshot())));
    expect(restored.hasDailyRoom("b", 10)).toBe(false);
  });

  it("never allows a model without limits", () => {
    expect(createBudget(limits).canUse("mystery", 1, 0)).toBe(false);
  });
});
