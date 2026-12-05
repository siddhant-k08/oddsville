import { LocationId } from "@oddsville/shared";
import { describe, expect, it } from "vitest";
import { corners, PIECE_SIDES, placeFor, PLACES, ROAD_CELLS, roadPath, standSpots, tileRoads, walkRoute } from "./map";

describe("road tiles", () => {
  const plus = [
    { x: 0, z: 0 },
    { x: 1, z: 0 },
    { x: -1, z: 0 },
    { x: 0, z: 1 },
    { x: 0, z: -1 },
    { x: 2, z: 0 },
    { x: 2, z: 1 },
  ];
  const tiles = new Map(tileRoads(plus, [{ x: -1, z: 0 }]).map((t) => [`${t.x},${t.z}`, t]));

  it("picks a crossroad, a bend, a crossing and dead ends", () => {
    expect(tiles.get("0,0")?.piece).toBe("crossroad");
    expect(tiles.get("2,0")?.piece).toBe("bend");
    expect(tiles.get("1,0")?.piece).toBe("straight");
    expect(tiles.get("0,1")?.piece).toBe("end");
    // A crossing marked on a tile that only connects east-west still becomes a crossing.
    expect(tiles.get("-1,0")?.piece).toBe("end");
  });

  it("turns an east-west piece a quarter to run north-south", () => {
    expect(tiles.get("1,0")?.quarters).toBe(0);
    expect(tileRoads([{ x: 0, z: 0 }, { x: 0, z: 1 }, { x: 0, z: 2 }])[1]?.quarters).toBe(1);
    // Dead ends open towards their neighbour: south unturned, north after a half turn.
    expect(tiles.get("0,-1")?.quarters).toBe(0);
    expect(tiles.get("0,1")?.quarters).toBe(2);
  });

  it("fits every tile of the town", () => {
    const town = tileRoads(ROAD_CELLS);
    expect(town).toHaveLength(ROAD_CELLS.length);
    expect(town.filter((t) => t.piece === "crossroad").length).toBeGreaterThan(1);
    expect(town.filter((t) => t.piece === "end")).toHaveLength(1);
    expect(Object.keys(PIECE_SIDES)).toContain(town[0]?.piece);
  });
});

describe("doorsteps", () => {
  it("gives ten residents ten different spots at each of the homes, reachable by road", () => {
    for (const home of ["west_homes", "east_homes"] as const) {
      const spots = Array.from({ length: 10 }, (_, slot) => placeFor(home, slot));
      expect(new Set(spots.map((p) => `${p.stand.x},${p.stand.z}`)).size).toBe(10);
      for (const spot of spots) {
        expect(walkRoute("square", spot).at(-1)).toEqual(spot.stand);
        expect(walkRoute(spot, "park")[0]).toEqual(spot.stand);
      }
    }
    expect(placeFor("cafe", 3)).toBe(PLACES.cafe);
  });
});

describe("walking", () => {
  it("finds the shortest road and keeps only its corners", () => {
    const path = roadPath({ x: -3, z: 0 }, { x: 0, z: 4 });
    expect(path).toHaveLength(8);
    expect(corners(path)).toEqual([{ x: -3, z: 0 }, { x: 0, z: 0 }, { x: 0, z: 4 }]);
  });

  it("refuses ends off the road", () => {
    expect(() => roadPath({ x: 5, z: 5 }, { x: 0, z: 0 })).toThrow();
  });

  it("walks from every place to every other, starting and ending where people stand", () => {
    for (const from of LocationId.options) {
      for (const to of LocationId.options) {
        const route = walkRoute(from, to);
        expect(route[0]).toEqual(PLACES[from].stand);
        expect(route.at(-1)).toEqual(PLACES[to].stand);
      }
    }
  });

  it("goes round the fountain to reach the town hall", () => {
    const route = walkRoute("square", "town_hall");
    expect(route).toContainEqual({ x: 0.95, z: -3.8 });
  });

  it("lines people up side by side, centred on the place", () => {
    const spots = standSpots("bakery", 3);
    expect(spots.map((s) => Number(s.x.toFixed(2)))).toEqual([-3.64, -3.2, -2.76]);
    expect(standSpots("bakery", 1)).toEqual([PLACES.bakery.stand]);
  });
});
