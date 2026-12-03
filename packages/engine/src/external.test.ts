import { WorldEvent } from "@oddsville/shared";
import { describe, expect, it } from "vitest";
import { createWorld, recordPaidAnswer } from "./index";
import { testConfig } from "./testing/fixtures";

const answer = { residentId: "dev", questionId: "q-1", commitment: "a".repeat(64) };

describe("recordPaidAnswer", () => {
  it("adds a public event with the next id and leaves the input alone", () => {
    const world = createWorld(testConfig());
    const result = recordPaidAnswer(world, answer);
    expect(result.events).toEqual([{ id: "e-1", tick: 0, day: 1, minute: 360, type: "paid_answer", ...answer }]);
    expect(WorldEvent.safeParse(result.events[0]).success).toBe(true);
    expect(result.world.nextEventId).toBe(2);
    expect(world.nextEventId).toBe(1);
  });

  it("refuses an unknown resident", () => {
    expect(() => recordPaidAnswer(createWorld(testConfig()), { ...answer, residentId: "ghost" })).toThrow();
  });
});
