import { z } from "zod";

const Env = z.object({
  DATABASE_URL: z.string().min(1),
  PORT: z.string().optional(),
  WORLD_PORT: z.string().optional(),
  CLOCK_MODE: z.enum(["live", "broadcast", ""]).optional(),
  WORLD_SEED: z.string().optional(),
  TICK_MS: z.string().optional(),
});

const Port = z.coerce.number().int().min(0).max(65535);
/** Overrides the clock mode, to run a town faster on a developer machine. */
const TickMs = z.coerce.number().int().min(100);

export function worldConfig(env: Record<string, string | undefined>) {
  const vars = Env.parse(env);
  return {
    databaseUrl: vars.DATABASE_URL,
    // Hosts such as Render set PORT themselves.
    port: Port.parse(vars.PORT || vars.WORLD_PORT || 8787),
    mode: vars.CLOCK_MODE || ("live" as const),
    ...(vars.WORLD_SEED ? { seed: vars.WORLD_SEED } : {}),
    ...(vars.TICK_MS ? { tickMs: TickMs.parse(vars.TICK_MS) } : {}),
  };
}
