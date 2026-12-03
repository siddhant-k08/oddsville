import { describe, expect, it } from "vitest";
import { AskReply, AskRequest, ServerMessage } from "./index";

const view = {
  clock: { tick: 1, day: 1, minute: 370 },
  tickMs: 50_000,
  residents: [{ id: "mara", name: "Mara", job: "Baker", location: "bakery", money: 90 }],
  businesses: [{ location: "bakery", ownerId: "mara", open: false }],
  markets: [],
};

describe("ServerMessage", () => {
  it.each([
    { type: "snapshot", snapshot: { ...view, log: [] } },
    { type: "tick", view, events: [] },
    { type: "log", entries: [{ consensusTimestamp: "1.2", url: "https://hashscan.io/testnet/transaction/1.2", events: [] }] },
  ])("accepts $type", (message) => {
    expect(ServerMessage.parse(message)).toEqual(message);
  });

  it("strips anything private a resident might carry", () => {
    const leaky = { ...view, residents: [{ ...view.residents[0], secrets: ["flour"], goals: ["x"] }] };
    const parsed = ServerMessage.parse({ type: "tick", view: leaky, events: [] });
    expect(JSON.stringify(parsed)).not.toContain("flour");
  });
});

describe("ask messages", () => {
  it("trims a question and refuses empty or long ones", () => {
    expect(AskRequest.parse({ question: "  Staying? " })).toEqual({ question: "Staying?" });
    for (const question of ["", "   ", "a".repeat(281)]) expect(AskRequest.safeParse({ question }).success).toBe(false);
  });

  it("never lets the mode or salt into a reply", () => {
    const reply = {
      questionId: "q-1",
      residentId: "dev",
      answer: "I am staying.",
      commitment: "a".repeat(64),
      receipt: { topicId: "0.0.2", sequenceNumber: 1, consensusTimestamp: "1.2", url: "https://hashscan.io/testnet/transaction/1.2" },
    };
    expect(AskReply.parse({ ...reply, mode: "lie", salt: "x" })).toEqual(reply);
  });
});
