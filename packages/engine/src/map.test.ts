import { LocationId } from "@oddsville/shared";
import { describe, expect, it } from "vitest";
import { MAP, nextHop } from "./index";

describe("map", () => {
  it("has two-way roads", () => {
    for (const from of LocationId.options) {
      for (const to of MAP[from]) expect(MAP[to]).toContain(from);
    }
  });

  it("connects every pair of locations", () => {
    for (const from of LocationId.options) {
      for (const to of LocationId.options) {
        let at = from;
        for (let hops = 0; at !== to; hops++) {
          expect(hops).toBeLessThan(LocationId.options.length);
          const step = nextHop(at, to);
          expect(MAP[at]).toContain(step);
          at = step;
        }
      }
    }
  });

  it("reaches the city only through the bus stop", () => {
    expect(MAP.city).toEqual(["bus_stop"]);
  });
});
