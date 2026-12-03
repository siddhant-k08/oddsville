import { describe, expect, it } from "vitest";
import { ServerMessage } from "./index";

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
