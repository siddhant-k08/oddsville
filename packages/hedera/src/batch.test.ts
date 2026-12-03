import type { WorldEvent } from "@oddsville/shared";
import { describe, expect, it } from "vitest";
import { MAX_MESSAGE_BYTES, packEvents } from "./batch";

const at = { tick: 1, day: 1, minute: 370 };
const talk = (n: number, text = "Hello there."): WorldEvent => ({
  ...at,
  id: `e-${n}`,
  type: "resident_talked",
  residentId: "mara",
  to: "dev",
  location: "bakery",
  text,
});
const resolved = (n: number): WorldEvent => ({ ...at, id: `e-${n}`, type: "market_resolved", marketId: "m-1", outcome: "no" });
const reveal = (n: number): WorldEvent => ({
  ...at,
  id: `e-${n}`,
  type: "receipt_revealed",
  questionId: "q-1",
  residentId: "dev",
  mode: "lie",
  answer: "x".repeat(500),
  salt: "a".repeat(32),
  commitment: "b".repeat(64),
});

const events = (body: string) => (JSON.parse(body) as { v: number; events: WorldEvent[] }).events;

describe("packEvents", () => {
  it("puts a quiet tick in one message", () => {
    const [message, ...rest] = packEvents([talk(1), talk(2)]);
    expect(rest).toEqual([]);
    expect(message).toMatchObject({ topic: "world", feature: "world_events", eventIds: ["e-1", "e-2"] });
    expect(events(message?.body ?? "")).toEqual([talk(1), talk(2)]);
  });

  it("splits a busy tick into messages that fit, keeping order", () => {
    const busy = Array.from({ length: 20 }, (_, i) => talk(i, "é".repeat(100)));
    const messages = packEvents(busy);
    expect(messages.length).toBeGreaterThan(1);
    for (const m of messages) expect(Buffer.byteLength(m.body)).toBeLessThanOrEqual(MAX_MESSAGE_BYTES);
    expect(messages.flatMap((m) => m.eventIds)).toEqual(busy.map((e) => e.id));
  });

  it("gives proof-worthy events a message each", () => {
    const messages = packEvents([talk(1), resolved(2), resolved(3), talk(4)]);
    expect(messages.map((m) => [m.feature, m.eventIds])).toEqual([
      ["world_events", ["e-1"]],
      ["market_resolved", ["e-2"]],
      ["market_resolved", ["e-3"]],
      ["world_events", ["e-4"]],
    ]);
  });

  it("sends reveals to the receipts topic", () => {
    expect(packEvents([reveal(1)])[0]).toMatchObject({ topic: "receipts", feature: "receipt_revealed" });
  });

  it("still sends an event too large for one message, for the SDK to chunk", () => {
    const huge = talk(1, "€".repeat(280));
    const messages = packEvents([huge, reveal(2)]);
    expect(messages.map((m) => m.eventIds)).toEqual([["e-1"], ["e-2"]]);
  });

  it("makes nothing from nothing", () => {
    expect(packEvents([])).toEqual([]);
  });
});
