import { openMarket } from "@oddsville/engine";
import { MarketTemplate } from "@oddsville/shared";
import { describe, expect, it } from "vitest";
import { createBudget } from "../llm/budget";
import { createLlm } from "../llm/client";
import { createFakeProvider } from "../llm/fake";
import { at, heroWorld } from "../town/fixtures";
import { gazetteDue, marketCandidates } from "./candidates";
import { writeMarket } from "./gazette";

describe("gazetteDue", () => {
  it.each([[8, 0, true], [12, 0, true], [20, 0, true], [4, 0, false], [0, 0, false], [8, 30, false], [10, 0, false]])(
    "at %i:%i is %s",
    (hour, minute, due) => {
      expect(gazetteDue(at(heroWorld(), hour * 60 + minute).clock)).toBe(due);
    },
  );
});

describe("marketCandidates", () => {
  const candidates = marketCandidates(heroWorld());

  it("offers only questions code can settle, and valid ones", () => {
    for (const candidate of candidates) expect(MarketTemplate.safeParse(candidate).success).toBe(true);
    expect(candidates.map((c) => c.condition.kind)).toEqual(expect.arrayContaining(["business_open", "relationship_status", "resident_location"]));
  });

  it("asks about the bakery opening by Day 3", () => {
    expect(candidates[0]).toEqual({
      condition: { kind: "business_open", residentId: "mara", day: 3 },
      question: "Will Mara's bakery open by the end of Day 3?",
      subjects: ["mara", "dev"],
      closeDay: 3,
    });
  });

  it("looks at least a day ahead later in the week", () => {
    expect(marketCandidates(at(heroWorld(), 600, 5))[0]?.closeDay).toBe(6);
  });

  it("does not offer what already has an open market", () => {
    const [first] = candidates;
    if (!first) throw new Error("no candidates");
    const world = openMarket(heroWorld(), { ...first, headline: "h", openingProbability: 0.5 }).world;
    expect(marketCandidates(world).some((c) => c.condition.kind === "business_open")).toBe(false);
  });
});

describe("writeMarket", () => {
  const world = heroWorld();
  const candidates = marketCandidates(world).map((template, i) => ({ template, odds: 0.2 + i / 100 }));
  const input = { world, candidates, news: ["Day 1 08:00 Juno told Priya: the flour is late"] };

  function llmSaying(reply: unknown) {
    const provider = createFakeProvider(() => JSON.stringify(reply));
    const llm = createLlm({
      chains: { routine: ["small"], important: ["big"] },
      provider: () => provider,
      budget: createBudget({ big: { rpm: 100, tpm: 1_000_000, rpd: 100 }, small: { rpm: 100, tpm: 1_000_000, rpd: 100 } }),
    });
    return { llm, provider };
  }

  it("lets the editor pick a question and write the headline, showing the town's odds", async () => {
    const { llm, provider } = llmSaying({ pick: 1, headline: "Partners, for now" });
    expect(await writeMarket(llm, input)).toEqual({ ok: true, template: candidates[1]?.template, headline: "Partners, for now" });
    expect(provider.requests[0]?.prompt).toContain("(town odds 21% yes)");
    expect(provider.requests[0]?.model).toBe("big");
    expect(provider.requests[0]?.prompt).toContain("the flour is late");
    expect(provider.requests[0]?.prompt).not.toContain("miller");
  });

  it("keeps headlines short and plain", async () => {
    const dash = String.fromCharCode(0x2014);
    const { llm } = llmSaying({ pick: 0, headline: `Bread ${dash} ${"a".repeat(200)}` });
    const market = await writeMarket(llm, input);
    expect(market).toMatchObject({ ok: true });
    expect(market.ok && market.headline.length).toBeLessThanOrEqual(140);
    expect(market.ok && market.headline).toContain("Bread, ");
  });

  it("fails on a pick that was not offered", async () => {
    const { llm } = llmSaying({ pick: 99, headline: "x" });
    expect(await writeMarket(llm, input)).toEqual({ ok: false, reason: "malformed" });
  });
});
