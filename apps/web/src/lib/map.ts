import type { LocationId } from "@oddsville/shared";

/** World units: one road tile is 1 x 1. x runs east, z runs south (towards the camera). */
export type Point = { x: number; z: number };

export type Place = {
  name: string;
  /** Where residents gather, standing in a row. */
  stand: Point;
  /** The road tile they reach this place from. */
  curb: Point;
  /** Points to walk through between the curb and the stand, curb side first. */
  approach?: Point[];
  /** Where the place's name floats, and how high. */
  label: Point & { y: number };
};

/** Every place in the engine, set on the town map. */
export const PLACES: Record<LocationId, Place> = {
  bakery: { name: "Bakery", stand: { x: -3.2, z: -0.78 }, curb: { x: -3, z: 0 }, label: { x: -3.3, z: -1.8, y: 1.3 } },
  cafe: { name: "Cafe", stand: { x: 3.2, z: -0.78 }, curb: { x: 3, z: 0 }, label: { x: 3.2, z: -1.9, y: 1.5 } },
  square: { name: "Town Square", stand: { x: 0, z: -1.25 }, curb: { x: 0, z: 0 }, label: { x: 0, z: -3.1, y: 1.25 } },
  town_hall: {
    name: "Town Hall",
    stand: { x: 0, z: -4.25 },
    curb: { x: 0, z: 0 },
    approach: [{ x: 0.95, z: -1.2 }, { x: 0.95, z: -3.8 }],
    label: { x: 0, z: -5.6, y: 1.9 },
  },
  market: { name: "Market", stand: { x: -3.6, z: 1.9 }, curb: { x: -3, z: 0 }, label: { x: -4.9, z: 1.1, y: 0.6 } },
  park: { name: "Park", stand: { x: 3.9, z: 1.7 }, curb: { x: 4, z: 0 }, label: { x: 4.4, z: 3.2, y: 0.5 } },
  bus_stop: { name: "Bus Stop", stand: { x: -0.78, z: 4.3 }, curb: { x: 0, z: 4 }, label: { x: -1.25, z: 3.3, y: 0.9 } },
  city: { name: "To the city", stand: { x: 0.3, z: 15.5 }, curb: { x: 0, z: 15 }, label: { x: 0, z: 10.5, y: 0.3 } },
  west_homes: { name: "West Homes", stand: { x: -10.4, z: 0.8 }, curb: { x: -10, z: 0 }, label: { x: -10.5, z: -1.6, y: 1.2 } },
  east_homes: { name: "East Homes", stand: { x: 10.4, z: 0.8 }, curb: { x: 10, z: 0 }, label: { x: 10.5, z: -1.6, y: 1.2 } },
};

export const placeName = (id: LocationId): string => PLACES[id].name;

const key = (x: number, z: number) => `${x},${z}`;

function line(from: Point, to: Point): Point[] {
  const cells: Point[] = [];
  const steps = Math.max(Math.abs(to.x - from.x), Math.abs(to.z - from.z));
  for (let i = 0; i <= steps; i++) {
    cells.push({ x: from.x + Math.sign(to.x - from.x) * i, z: from.z + Math.sign(to.z - from.z) * i });
  }
  return cells;
}

/** The road tiles: the main and back streets, a street each side of town, cross roads and the road south to the city. */
export const ROAD_CELLS: Point[] = (() => {
  const all = [
    ...line({ x: -22, z: 0 }, { x: 22, z: 0 }),
    ...line({ x: -22, z: 7 }, { x: 22, z: 7 }),
    ...line({ x: -22, z: -7 }, { x: 22, z: -7 }),
    ...line({ x: -22, z: 12 }, { x: 22, z: 12 }),
    ...[-22, -8, 8, 22].flatMap((x) => line({ x, z: -7 }, { x, z: 12 })),
    ...line({ x: 0, z: 1 }, { x: 0, z: 6 }),
    ...line({ x: 0, z: 8 }, { x: 0, z: 22 }),
  ];
  const seen = new Set<string>();
  return all.filter((c) => !seen.has(key(c.x, c.z)) && seen.add(key(c.x, c.z)));
})();

/** Tiles drawn as a zebra crossing instead of plain road. */
export const CROSSINGS: Point[] = [
  { x: -2, z: 0 },
  { x: 2, z: 0 },
  { x: 0, z: 2 },
  { x: -2, z: 7 },
  { x: 2, z: 7 },
];

export type Side = "N" | "E" | "S" | "W";
const OFFSETS: Record<Side, Point> = { N: { x: 0, z: -1 }, E: { x: 1, z: 0 }, S: { x: 0, z: 1 }, W: { x: -1, z: 0 } };
/** Sides in the order a quarter turn about +y (anticlockwise from above) carries them. */
const TURN_ORDER: Side[] = ["N", "W", "S", "E"];

export type PieceName = "straight" | "crossroad" | "intersection" | "bend" | "end" | "crossing";
/** The sides each piece connects when not rotated, as the Kenney roads kit models them. */
export const PIECE_SIDES: Record<PieceName, Side[]> = {
  straight: ["E", "W"],
  crossing: ["E", "W"],
  crossroad: ["N", "E", "S", "W"],
  intersection: ["E", "S", "W"],
  bend: ["S", "E"],
  end: ["S"],
};

function turned(sides: Side[], quarters: number): Set<Side> {
  return new Set(sides.map((s) => TURN_ORDER[(TURN_ORDER.indexOf(s) + quarters) % 4] as Side));
}

export type Tile = Point & { piece: PieceName; quarters: number };

/** Picks the road piece and rotation for every tile from which neighbours are road too. */
export function tileRoads(cells: Point[], crossings: Point[] = []): Tile[] {
  const roads = new Set(cells.map((c) => key(c.x, c.z)));
  const zebra = new Set(crossings.map((c) => key(c.x, c.z)));
  return cells.map((cell) => {
    const open = (Object.keys(OFFSETS) as Side[]).filter((s) => roads.has(key(cell.x + OFFSETS[s].x, cell.z + OFFSETS[s].z)));
    const piece: PieceName =
      open.length === 4
        ? "crossroad"
        : open.length === 3
          ? "intersection"
          : open.length === 1 || open.length === 0
            ? "end"
            : open.includes("N") === open.includes("S")
              ? zebra.has(key(cell.x, cell.z))
                ? "crossing"
                : "straight"
              : "bend";
    const want = new Set(open.length === 0 ? ["S"] : open);
    for (let quarters = 0; quarters < 4; quarters++) {
      const got = turned(PIECE_SIDES[piece], quarters);
      if (got.size === want.size && [...want].every((s) => got.has(s as Side))) return { ...cell, piece, quarters };
    }
    throw new Error(`no rotation of ${piece} fits ${open.join("")}`);
  });
}

/** The shortest walk along the road tiles between two of them (4-way steps). */
export function roadPath(from: Point, to: Point, cells: Point[] = ROAD_CELLS): Point[] {
  const roads = new Set(cells.map((c) => key(c.x, c.z)));
  const start = key(from.x, from.z);
  const goal = key(to.x, to.z);
  if (!roads.has(start) || !roads.has(goal)) throw new Error("both ends must be road tiles");
  const previous = new Map<string, string | null>([[start, null]]);
  const queue: Point[] = [from];
  while (queue.length > 0) {
    const cell = queue.shift() as Point;
    if (key(cell.x, cell.z) === goal) break;
    for (const offset of Object.values(OFFSETS)) {
      const next = { x: cell.x + offset.x, z: cell.z + offset.z };
      const id = key(next.x, next.z);
      if (!roads.has(id) || previous.has(id)) continue;
      previous.set(id, key(cell.x, cell.z));
      queue.push(next);
    }
  }
  const path: Point[] = [];
  for (let at: string | null | undefined = goal; at; at = previous.get(at)) {
    const [x, z] = at.split(",").map(Number) as [number, number];
    path.unshift({ x, z });
  }
  return path;
}

/** Keeps only the corners of a path, so walkers move in straight runs. */
export function corners(path: Point[]): Point[] {
  return path.filter((p, i) => {
    const before = path[i - 1];
    const after = path[i + 1];
    if (!before || !after) return true;
    return (p.x - before.x) * (after.z - p.z) !== (p.z - before.z) * (after.x - p.x);
  });
}

/**
 * Doorsteps in the homes districts, so neighbours spread over both streets instead of huddling: distance from the
 * centre, where they stand, and the road they come by. West Homes mirrors East Homes.
 */
const DOORSTEPS = [
  { x: 9.3, z: 0.8, road: 0 },
  { x: 11, z: 6.2, road: 7 },
  { x: 11, z: -0.8, road: 0 },
  { x: 9.3, z: 11.2, road: 12 },
  { x: 10.2, z: -6.2, road: -7 },
  { x: 9.3, z: 6.2, road: 7 },
  { x: 11.1, z: 0.8, road: 0 },
  { x: 11, z: 11.2, road: 12 },
  { x: 9.3, z: -0.8, road: 0 },
  { x: 11, z: 7.8, road: 7 },
] as const;

export const isHome = (id: LocationId) => id === "west_homes" || id === "east_homes";

/** Where one particular resident goes at a place: their own doorstep at home, the shared spot elsewhere. */
export function placeFor(id: LocationId, slot: number): Place {
  if (!isHome(id)) return PLACES[id];
  const door = DOORSTEPS[slot % DOORSTEPS.length] as (typeof DOORSTEPS)[number];
  const x = id === "west_homes" ? -door.x : door.x;
  return { ...PLACES[id], stand: { x, z: door.z }, curb: { x: Math.round(x), z: door.road } };
}

/** Where a walker steps, keeping to one side of the road so two walkers rarely meet head on. */
export function walkRoute(from: LocationId | Place, to: LocationId | Place, lane = 0.3): Point[] {
  const a = typeof from === "string" ? PLACES[from] : from;
  const b = typeof to === "string" ? PLACES[to] : to;
  const road = corners(roadPath(a.curb, b.curb)).map((p, i, all) => {
    // Shift each corner to the right of the direction of travel.
    const next = all[i + 1] ?? p;
    const prev = all[i - 1] ?? p;
    const dx = Math.sign(next.x - prev.x);
    const dz = Math.sign(next.z - prev.z);
    return { x: p.x - dz * lane, z: p.z + dx * lane };
  });
  return [a.stand, ...[...(a.approach ?? [])].reverse(), ...road, ...(b.approach ?? []), b.stand];
}

/** Spots for everyone standing at one place, side by side. */
export function standSpots(place: LocationId, count: number, gap = 0.44): Point[] {
  const { stand } = PLACES[place];
  return Array.from({ length: count }, (_, i) => ({ x: stand.x + (i - (count - 1) / 2) * gap, z: stand.z }));
}
