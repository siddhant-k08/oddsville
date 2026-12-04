import type { AnswerMode, Market } from "@oddsville/shared";
import { z } from "zod";

export const ODDS = "oddsville.odds";
export const MOOD = "oddsville.mood";
export const WEALTH = "oddsville.wealth";
export const HONESTY = "oddsville.honesty";
/** A resident's record as a tipster, as JSON: {"sold","right","wrong","refunded"}. Code judges every call. */
export const TIPS = "oddsville.tips";
export const LIVE_KEYS = [ODDS, MOOD, WEALTH, HONESTY, TIPS] as const;
/** The records only the town may write: what others say about a resident. */
export const TOWN_KEYS: readonly LiveKey[] = [HONESTY, TIPS];
/** The records a resident may write about themself. Honesty is for others to say. */
export const OWN_KEYS = [ODDS, MOOD, WEALTH] as const;

export type LiveKey = (typeof LIVE_KEYS)[number];
export type LiveRecords = Record<LiveKey, string>;

/** What the town knows about one resident right now. */
export type TownFacts = {
  residentId: string;
  money: number;
  markets: Market[];
  /** YES price by market id, where a market has one; otherwise its opening odds stand. */
  prices?: Record<string, number>;
  /** A relationship that started out friendlier has turned to rivalry. */
  rival: boolean;
  businessOpen: boolean;
  /** How paid answers that have since been revealed were given. */
  answers: AnswerMode[];
  /** Tips sold and how the judged ones came out. */
  tips?: { sold: number; right: number; wrong: number; refunded: number } | undefined;
};

const SHORT_OF_MONEY = 20;
const DOUBTED_BELOW = 0.4;
const ODDS_STEP = 0.05;
const WEALTH_STEP = 25;
const QUESTION_MAX = 80;

export function deriveRecords(facts: TownFacts): LiveRecords {
  const about = facts.markets
    .filter((m) => m.status === "open" && m.subjects.includes(facts.residentId))
    .map((m) => ({
      id: m.id,
      q: m.question.slice(0, QUESTION_MAX),
      yes: facts.prices?.[m.id] ?? m.openingProbability,
      closes: m.closeDay,
    }));
  const mood = (): string => {
    if (facts.money < SHORT_OF_MONEY) return "worried about money";
    if (about.some((m) => m.yes < DOUBTED_BELOW)) return "under doubt";
    if (facts.rival) return "bitter";
    if (facts.businessOpen) return "proud";
    return about.length > 0 ? "watched" : "content";
  };
  const count = (mode: AnswerMode) => facts.answers.filter((a) => a === mode).length;
  const honesty =
    facts.answers.length === 0 ? "unproven" : `${count("truth")} true, ${count("lie")} false, ${count("refuse")} refused`;
  const { sold = 0, right = 0, wrong = 0, refunded = 0 } = facts.tips ?? {};
  return {
    [ODDS]: JSON.stringify(about),
    [MOOD]: mood(),
    [WEALTH]: String(facts.money),
    [HONESTY]: honesty,
    [TIPS]: JSON.stringify({ sold, right, wrong, refunded }),
  };
}

const OddsList = z.array(z.object({ id: z.string(), yes: z.number().min(0).max(1) }));

function parseOdds(raw: string | null | undefined) {
  try {
    return OddsList.safeParse(JSON.parse(raw ?? "")).data;
  } catch {
    return undefined;
  }
}

/** The odds in a resident's record, by market id. Anything unreadable counts as no odds. */
export const readOddsRecord = (raw: string | null | undefined): Record<string, number> =>
  Object.fromEntries((parseOdds(raw) ?? []).map((m) => [m.id, m.yes]));

function oddsMoved(before: string, after: string): boolean {
  const old = parseOdds(before);
  const now = parseOdds(after) ?? [];
  if (!old || old.length !== now.length) return true;
  return now.some((m) => {
    const was = old.find((o) => o.id === m.id);
    return !was || Math.abs(was.yes - m.yes) >= ODDS_STEP - 1e-9;
  });
}

/** The records worth paying gas for: only meaningful changes are written. */
export function changedKeys(current: Partial<Record<string, string>>, next: LiveRecords): LiveKey[] {
  return LIVE_KEYS.filter((key) => {
    const before = current[key];
    if (!before) return true;
    if (key === ODDS) return oddsMoved(before, next[key]);
    if (key === WEALTH) return !(Math.abs(Number(before) - Number(next[key])) < WEALTH_STEP);
    return before !== next[key];
  });
}
