import { describe, expect, it } from "vitest";
import { worldConfig } from "./config";

describe("worldConfig", () => {
  it("defaults to a live clock on port 8787", () => {
    expect(worldConfig({ DATABASE_URL: "postgres://x" })).toEqual({ databaseUrl: "postgres://x", port: 8787, mode: "live" });
  });

  it("takes the host's PORT over WORLD_PORT, and an optional seed", () => {
    const env = { DATABASE_URL: "postgres://x", PORT: "10000", WORLD_PORT: "8787", CLOCK_MODE: "broadcast", WORLD_SEED: "s" };
    expect(worldConfig(env)).toEqual({ databaseUrl: "postgres://x", port: 10000, mode: "broadcast", seed: "s" });
  });

  it("lets a local run set its own tick length", () => {
    expect(worldConfig({ DATABASE_URL: "x", TICK_MS: "2500" })).toMatchObject({ tickMs: 2500 });
    expect(() => worldConfig({ DATABASE_URL: "x", TICK_MS: "5" })).toThrow();
  });

  it.each<[string, Record<string, string>]>([
    ["no database", {}],
    ["a bad port", { DATABASE_URL: "x", WORLD_PORT: "nope" }],
    ["an unknown clock", { DATABASE_URL: "x", CLOCK_MODE: "warp" }],
  ])("refuses %s", (_name, env) => {
    expect(() => worldConfig(env)).toThrow();
  });
});
