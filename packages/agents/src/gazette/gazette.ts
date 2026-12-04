import type { World } from "@oddsville/engine";
import type { MarketTemplate } from "@oddsville/shared";
import { z } from "zod";
import type { Llm, LlmFailure } from "../llm/client";
import { toModelSchema } from "../llm/schema";
import { plainText } from "../text";

const HEADLINE_MAX = 140;

const SYSTEM = `You edit the Oddsville Gazette, which opens betting markets on the town's stories.
From the public news, pick the one question that makes the best story now, and write its headline of at most 100 characters.
Each question comes with the town's odds, worked out by simulating the town; they are fixed and not yours to change. The headline may hint at them.
The headline sounds like a newspaper and must not repeat the question. Use only what the news shows. Write plain sentences without long dashes.
Reply as {"pick":NUMBER,"headline":TEXT}.`;

/** A question the Gazette may open, with the odds the town's simulation gives it. */
export type Priced = { template: MarketTemplate; odds: number };

type Input = { world: World; candidates: Priced[]; news: string[] };

export type Written = { ok: true; template: MarketTemplate; headline: string } | { ok: false; reason: LlmFailure };

const Headline = z
  .string()
  .trim()
  .min(1)
  .transform((text) => plainText(text).slice(0, HEADLINE_MAX).trim());
/** The editor picks one of the offered questions and writes its headline. The odds come from code. */
export async function writeMarket(llm: Llm, { world, candidates, news }: Input): Promise<Written> {
  const pick = z.number().int().min(0).max(candidates.length - 1);
  const hour = String(Math.floor(world.clock.minute / 60)).padStart(2, "0");
  const prompt = [
    `Day ${world.clock.day}, ${hour}:00.`,
    ["Public news:", ...(news.length > 0 ? news : ["Nothing has happened yet."])].join("\n"),
    ["Questions you may open:", ...candidates.map((c, i) => `${i}. ${c.template.question} (town odds ${Math.round(c.odds * 100)}% yes)`)].join("\n"),
  ].join("\n\n");

  const result = await llm.generate({
    tier: "important",
    system: SYSTEM,
    prompt,
    jsonSchema: toModelSchema(z.object({ pick, headline: z.string() })),
    parse: z.object({ pick, headline: Headline }),
  });
  if (!result.ok) return { ok: false, reason: result.reason };
  const picked = candidates[result.data.pick];
  if (!picked) return { ok: false, reason: "malformed" };
  return { ok: true, template: picked.template, headline: result.data.headline };
}
