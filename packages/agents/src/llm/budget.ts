import { z } from "zod";

export const Limits = z.object({
  rpm: z.number().int().positive(),
  tpm: z.number().int().positive(),
  rpd: z.number().int().positive(),
});
export type Limits = z.infer<typeof Limits>;

/** Requests of the last day by model, kept so a restart does not forget them. */
export const Usage = z.record(z.string(), z.array(z.object({ at: z.number(), tokens: z.number() })));
export type Usage = z.infer<typeof Usage>;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** Free-tier quotas are per model: requests and tokens per minute, requests per rolling day. */
export function createBudget(limits: Record<string, Limits>, initial: Usage = {}) {
  const used: Usage = structuredClone(initial);
  const restingUntil = new Map<string, number>();

  const lastDay = (model: string, now: number) => {
    const entries = (used[model] ?? []).filter((e) => e.at > now - DAY);
    used[model] = entries;
    return entries;
  };

  const hasDailyRoom = (model: string, now: number): boolean => {
    const limit = limits[model];
    return limit !== undefined && lastDay(model, now).length < limit.rpd;
  };

  return {
    hasDailyRoom,
    canUse(model: string, tokens: number, now: number): boolean {
      const limit = limits[model];
      if (!limit || now < (restingUntil.get(model) ?? 0) || !hasDailyRoom(model, now)) return false;
      const lastMinute = lastDay(model, now).filter((e) => e.at > now - MINUTE);
      const spent = lastMinute.reduce((sum, e) => sum + e.tokens, 0);
      return lastMinute.length < limit.rpm && spent + tokens <= limit.tpm;
    },
    /** Counts a request. The returned entry can be corrected once the real token count is known. */
    record(model: string, tokens: number, now: number) {
      const entry = { at: now, tokens };
      lastDay(model, now).push(entry);
      return entry;
    },
    rest(model: string, until: number): void {
      restingUntil.set(model, until);
    },
    /** Share of the day's requests already spent across these models, from 0 to 1. */
    pressure(models: string[], now: number): number {
      let spent = 0;
      let allowed = 0;
      for (const model of models) {
        const rpd = limits[model]?.rpd ?? 0;
        spent += Math.min(lastDay(model, now).length, rpd);
        allowed += rpd;
      }
      return allowed === 0 ? 1 : spent / allowed;
    },
    snapshot: (): Usage => structuredClone(used),
  };
}
export type Budget = ReturnType<typeof createBudget>;
