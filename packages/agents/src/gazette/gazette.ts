import type { World } from "@oddsville/engine";
import type { MarketTemplate } from "@oddsville/shared";
import { z } from "zod";
import type { Llm, LlmFailure } from "../llm/client";
import { toModelSchema } from "../llm/schema";
import { plainText } from "../text";

const HEADLINE_MAX = 140;
const ODDS = { min: 0.05, max: 0.95 };

const SYSTEM = `You edit the Oddsville Gazette, which opens betting markets on the town's stories.
From the public news, pick the one question that makes the best story now. Write a headline of at most 100 characters and your honest estimate of the probability that the answer is YES, from 0 to 1.
The headline sounds like a newspaper and must not repeat the question. Judge the odds from the news; answer 0.5 only for a true toss-up.
Use only what the news shows. Write plain sentences without long dashes.
Reply as {"pick":NUMBER,"headline":TEXT,"probability":NUMBER}.`;

type Input = { world: World; candidates: MarketTemplate[]; news: string[] };

export type Written =
  | { ok: true; template: MarketTemplate; headline: string; openingProbability: number }
  | { ok: false; reason: LlmFailure };

const Headline = z
  .string()
  .trim()
  .min(1)
  .transform((text) => plainText(text).slice(0, HEADLINE_MAX).trim());
const Odds = z
  .number()
  .min(0)
  .max(1)
  .transform((p) => Math.min(ODDS.max, Math.max(ODDS.min, p)));

/** The editor picks one of the offered questions, writes its headline and sets the opening odds. */
export async function writeMarket(llm: Llm, { world, candidates, news }: Input): Promise<Written> {
  const pick = z.number().int().min(0).max(candidates.length - 1);
  const hour = String(Math.floor(world.clock.minute / 60)).padStart(2, "0");
  const prompt = [
    `Day ${world.clock.day}, ${hour}:00.`,
    ["Public news:", ...(news.length > 0 ? news : ["Nothing has happened yet."])].join("\n"),
    ["Questions you may open:", ...candidates.map((c, i) => `${i}. ${c.question}`)].join("\n"),
  ].join("\n\n");

  const result = await llm.generate({
    tier: "important",
    system: SYSTEM,
    prompt,
    jsonSchema: toModelSchema(z.object({ pick, headline: z.string(), probability: z.number() })),
    parse: z.object({ pick, headline: Headline, probability: Odds }),
  });
  if (!result.ok) return { ok: false, reason: result.reason };
  const template = candidates[result.data.pick];
  if (!template) return { ok: false, reason: "malformed" };
  return { ok: true, template, headline: result.data.headline, openingProbability: result.data.probability };
}
