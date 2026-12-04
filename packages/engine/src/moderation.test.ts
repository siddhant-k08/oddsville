import { WorldEvent } from "@oddsville/shared";
import { describe, expect, it } from "vitest";
import { cancelMarket, createWorld, moveIn, openMarket, renameVisitor, sendAway, tick, type NewcomerInput, type World } from "./index";
import { testConfig } from "./testing/fixtures";
import { resident } from "./testing/helpers";

const by = { name: "Sid", address: `0x${"a".repeat(40)}`, at: new Date(0).toISOString() };
const ada: NewcomerInput = { id: "ada", name: "Ada", job: "barista", character: { traits: ["shy"], goals: ["Win"], secret: "None." }, look: "character-male-a", by: "Sid", address: by.address };
const question = {
  condition: { kind: "resident_location", residentId: "dev", location: "city" },
  question: "Will Dev be in the city at the end of Day 1?",
  subjects: ["dev"],
  closeDay: 1,
  headline: "h",
  openingProbability: 0.5,
} as const;

describe("moderation", () => {
  it("calls off a visitor's market for good: closed, never resolved, and its room freed", () => {
    const opened = openMarket(createWorld(testConfig()), { ...question, subjects: ["dev"], suggestedBy: by }).world;
    const { world, events } = cancelMarket(opened, "m-1");
    expect(world.markets[0]).toMatchObject({ status: "closed", cancelled: true });
    expect(events).toEqual([expect.objectContaining({ type: "market_closed", marketId: "m-1", cancelled: true })]);
    expect(WorldEvent.safeParse(events[0]).success).toBe(true);
    const midnight: World = { ...world, clock: { tick: 107, day: 1, minute: 1430 } };
    expect(tick(midnight, {}).world.markets[0]?.status).toBe("closed");
    expect(() => cancelMarket(world, "m-1")).toThrow(/open visitor market/);
  });

  it("leaves the Gazette's own markets alone", () => {
    const opened = openMarket(createWorld(testConfig()), { ...question, subjects: ["dev"] }).world;
    expect(() => cancelMarket(opened, "m-1")).toThrow(/visitor market/);
  });

  it("sends a newcomer away on foot, never a founding resident", () => {
    const town = moveIn(createWorld(testConfig()), ada).world;
    expect(resident(sendAway(town, "ada").world, "ada").newcomer?.leaving).toBe(true);
    expect(() => sendAway(town, "mara")).toThrow(/only a newcomer/);
  });

  it("carries a visitor's new name to their newcomer and their markets", () => {
    let world = moveIn(createWorld(testConfig()), ada).world;
    world = openMarket(world, { ...question, subjects: ["dev"], suggestedBy: by }).world;
    const renamed = renameVisitor(world, by.address.toUpperCase().replace("0X", "0x"), "Sam").world;
    expect(resident(renamed, "ada").newcomer?.by).toBe("Sam");
    expect(renamed.markets[0]?.suggestedBy?.name).toBe("Sam");
  });
});
