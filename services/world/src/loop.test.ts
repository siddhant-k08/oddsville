import { describe, expect, it } from "vitest";
import { createLoop } from "./loop";

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

describe("createLoop", () => {
  it("runs again and again, one at a time, even after errors", async () => {
    let runs = 0;
    let running = 0;
    let overlapped = false;
    const errors: unknown[] = [];
    const loop = createLoop({
      run: async () => {
        overlapped ||= running > 0;
        running++;
        await pause(5);
        running--;
        if (++runs === 2) throw new Error("database away");
      },
      delayMs: () => 1,
      onError: (e) => errors.push(e),
    });
    await pause(80);
    await loop.stop();
    expect(runs).toBeGreaterThan(3);
    expect(overlapped).toBe(false);
    expect(errors).toHaveLength(1);
  });

  it("finishes the current run before stopping, and runs no more", async () => {
    let finished = 0;
    const loop = createLoop({
      run: async () => {
        await pause(20);
        finished++;
      },
      delayMs: () => 0,
      onError: () => {},
    });
    await pause(5);
    await loop.stop();
    expect(finished).toBe(1);
    await pause(40);
    expect(finished).toBe(1);
  });
});
