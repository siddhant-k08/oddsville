/** Where every static model of the town goes. Pure data, so the town looks the same on every load. */

import type { Roof } from "./assets";

export type Prop = { model: string; x: number; z: number; rot?: number; scale?: number; roof?: Roof };
/** A flat coloured area on the ground, from one corner to the other. */
export type Patch = { x0: number; z0: number; x1: number; z1: number; color: string; y?: number };

const HALF = Math.PI;
const QUARTER = Math.PI / 2;

/** A small fixed-seed random generator (mulberry32). */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const c = (name: string) => `commercial/${name}`;
const s = (name: string) => `suburban/${name}`;
const r = (name: string) => `roads/${name}`;

export const PATCHES: Patch[] = [
  // Paved squares
  { x0: -1.5, z0: -6.6, x1: 1.5, z1: -0.5, color: "#c6c9d6" },
  { x0: -6.5, z0: 0.5, x1: -0.5, z1: 6.5, color: "#c6c9d6" },
  { x0: -6.2, z0: 0.8, x1: -0.8, z1: 6.2, color: "#b7bbcc", y: 0.012 },
  // The park lawn
  { x0: 0.5, z0: 0.5, x1: 7.5, z1: 6.5, color: "#c6c9d6" },
  { x0: 0.8, z0: 0.8, x1: 7.2, z1: 6.2, color: "#8fd06a", y: 0.012 },
  // Farmland south of town, in strips
  ...Array.from({ length: 6 }, (_, i) => ({
    x0: -19,
    z0: 14 + i * 2.2,
    x1: -2,
    z1: 15.8 + i * 2.2,
    color: i % 2 === 0 ? "#e9c64e" : "#7fbf55",
  })),
  ...Array.from({ length: 6 }, (_, i) => ({
    x0: 2,
    z0: 14 + i * 2.2,
    x1: 19,
    z1: 15.8 + i * 2.2,
    color: i % 2 === 0 ? "#78b84f" : "#e2bb45",
  })),
];

/** Shops and flats north of the main street, homes further out, houses along the back street. */
export function buildings(): Prop[] {
  const props: Prop[] = [
    // North west block, the bakery at its front
    { model: c("building-c"), x: -6.8, z: -1.6 },
    { model: c("building-a"), x: -5.75, z: -1.55 },
    { model: c("building-e"), x: -3.9, z: -1.55 },
    { model: c("detail-awning-wide"), x: -3.9, z: -1.32 },
    { model: c("building-d"), x: -2.2, z: -1.55 },
    { model: c("building-l"), x: -6.4, z: -3.4 },
    { model: c("building-g"), x: -4.6, z: -3.3 },
    { model: c("building-i"), x: -2.6, z: -3.4 },
    { model: c("building-m"), x: -6.3, z: -5.4 },
    { model: c("building-n"), x: -3.8, z: -5.6 },
    // Town hall behind the square
    { model: c("building-k"), x: 0, z: -5.6 },
    // North east block, the cafe at its front
    { model: c("building-h"), x: 2.2, z: -1.6 },
    { model: c("building-c"), x: 3.4, z: -1.6 },
    { model: c("building-b"), x: 4.6, z: -1.55 },
    { model: c("building-f"), x: 5.75, z: -1.55 },
    { model: c("building-a"), x: 6.85, z: -1.55 },
    { model: c("building-j"), x: 3.2, z: -3.5 },
    { model: c("building-l"), x: 5.9, z: -3.5 },
    { model: c("building-m"), x: 2.6, z: -5.5 },
    { model: c("building-g"), x: 4.4, z: -5.4 },
    { model: c("building-i"), x: 6.2, z: -5.5 },
  ];
  // Homes either side of the centre, facing the streets
  const homes = "abcdefghijklmnopqrstu".split("").map((l) => s(`building-type-${l}`));
  const pick = rng(7);
  const roofs: Roof[] = ["blue", "red", "teal", "slate", "ochre", "red", "blue", "green", "teal", "slate"];
  let count = 0;
  const house = (x: number, z: number, rot: number) => {
    props.push({ model: homes[Math.floor(pick() * homes.length)] as string, x, z, rot, roof: roofs[count++ % roofs.length] });
  };
  for (const x of [-9.2, -11.2, -13.2, -15.2]) {
    house(x, -1.7, 0);
    house(-x, -1.7, 0);
    house(x, 1.75, HALF);
    house(-x, 1.75, HALF);
    house(x, 5.3, 0);
    house(-x, 5.3, 0);
    house(x, 8.7, HALF);
    house(-x, 8.7, HALF);
  }
  for (const x of [-5.8, -3.8, -1.8, 1.8, 3.8, 5.8]) {
    house(x, 8.7, HALF);
    house(x, 10.6, 0);
  }
  for (const z of [-3.6, -5.6]) {
    house(-9.5, z, 0);
    house(9.5, z, 0);
    house(-12, z, 0);
    house(12, z, 0);
  }
  // The outer town: nobody lives here yet, it is the rest of the place.
  const shops = "abcdefghijklmn".split("").map((l) => c(`building-${l}`));
  const far = "abcdefgh".split("").map((l) => c(`low-detail-building-${l}`));
  const block = (models: string[], x: number, z: number, scale = 1) => {
    props.push({ model: models[Math.floor(pick() * models.length)] as string, x, z, ...(scale === 1 ? {} : { scale }) });
  };
  for (const side of [-1, 1]) {
    // Beyond the north street
    for (const x of [2.2, 3.9, 5.7, 10, 11.8, 13.7, 15.6, 17.4, 19.2, 20.8]) block(shops, side * x, -8.9);
    for (const x of [3, 6, 11, 15, 19]) block(far, side * x, -11, 1.15);
    // Shops at both ends of the main street, homes behind them
    for (const x of [18.3, 20.4]) {
      block(shops, side * x, -1.6);
      block(shops, side * x, -3.5);
      block(shops, side * x, -5.5);
      house(side * x, 1.75, HALF);
      house(side * x, 5.3, 0);
      house(side * x, 8.7, HALF);
      house(side * x, 10.5, 0);
    }
    for (const z of [-3.6, -5.6]) {
      house(side * 14.2, z, 0);
      house(side * 16.3, z, 0);
    }
    for (const x of [16.9]) {
      house(side * x, -1.7, 0);
      house(side * x, 1.75, HALF);
      house(side * x, 5.3, 0);
      house(side * x, 8.7, HALF);
    }
    for (const x of [9.5, 11.4, 13.3, 15.2]) house(side * x, 10.5, 0);
    // South of the last street, before the fields
    for (const x of [2.2, 4.1, 6, 10, 12, 14, 16, 18, 20]) house(side * x, 13.1, HALF);
  }
  // The city on the horizon, at the end of the road south
  const towers = ["a", "b", "c", "d", "e"].map((l) => c(`building-skyscraper-${l}`));
  for (const [i, x] of [-7, -5, -3, -1.4, 1.4, 3, 5, 7].entries()) {
    props.push({ model: towers[i % towers.length] as string, x, z: 31 + (i % 3), scale: 1.6 });
  }
  return props;
}

/** Stalls, lamps, signs and planters. */
export function streetDetails(): Prop[] {
  const props: Prop[] = [];
  // Market stalls with crates
  for (const [x, z] of [
    [-5, 2.2],
    [-2.4, 2.2],
    [-5, 4.4],
    [-2.4, 4.4],
  ] as const) {
    props.push({ model: c("detail-parasol-a"), x, z, scale: 1.4, roof: "red" });
    props.push({ model: "cars/box", x: x - 0.3, z: z + 0.55, scale: 0.28 });
    props.push({ model: "cars/box", x: x + 0.3, z: z + 0.55, scale: 0.24, rot: 0.4 });
  }
  // Cafe parasols
  props.push({ model: c("detail-parasol-b"), x: 2.6, z: -0.85 }, { model: c("detail-parasol-b"), x: 4.2, z: -0.85 });
  // Planters round the market and square
  for (const x of [-6.1, -4.2, -2.4, -1]) props.push({ model: s("planter"), x, z: 6.15 });
  for (const z of [-1.2, -3.8]) props.push({ model: s("planter"), x: -1.25, z }, { model: s("planter"), x: 1.25, z });
  // Street lamps
  for (const x of [-12, -6, 6, 12]) props.push({ model: r("light-square"), x, z: -0.62, rot: HALF });
  for (const x of [-9, -3, 3, 9]) props.push({ model: r("light-square"), x, z: 0.62 });
  props.push({ model: r("traffic-light"), x: -0.62, z: -0.62 }, { model: r("traffic-light"), x: 0.62, z: 6.38, rot: HALF });
  // Bus stop sign, and the sign to the city
  props.push({ model: r("road-sign-empty"), x: -0.62, z: 3.7 });
  props.push({ model: r("sign-highway"), x: 0.72, z: 12.5, rot: QUARTER });
  return props;
}

/** Woods to the north, trees round the park and between the homes. */
export function trees(): Prop[] {
  const props: Prop[] = [];
  const pick = rng(11);
  const tree = (x: number, z: number, big = pick() > 0.35) =>
    props.push({ model: s(big ? "tree-large" : "tree-small"), x, z, rot: pick() * Math.PI * 2, scale: 1.55 + pick() * 0.5 });
  // Park
  for (const [x, z] of [
    [1.3, 1.4],
    [6.8, 1.3],
    [1.4, 5.7],
    [6.7, 5.6],
    [1.2, 3.4],
    [7, 3.6],
  ] as const) {
    tree(x, z, true);
  }
  // Woods north of the town, thinning out near the buildings
  for (let i = 0; i < 230; i++) {
    const x = -30 + pick() * 60;
    const z = -12.2 - Math.pow(pick(), 0.8) * 18;
    tree(x, z);
  }
  // East and west edges
  for (let i = 0; i < 90; i++) {
    const side = pick() > 0.5 ? 1 : -1;
    tree(side * (23.4 + pick() * 8), -11 + pick() * 30);
  }
  // A few between homes and along the road south
  for (const [x, z] of [
    [-10.2, -2.9],
    [10.3, -2.9],
    [-6.9, 3.5],
    [-9.2, 3.4],
    [9.2, 3.4],
    [-17.8, 3.5],
    [17.8, 3.5],
    [-12.5, 3.4],
    [12.5, 3.4],
    [-1.2, -8.6],
    [1.2, -8.6],
    [-7, -8.7],
    [7, -8.7],
    [-1.3, 9.6],
    [1.3, 9.6],
    [-1.2, 10.4],
    [1.2, 13.4],
    [-6.9, 9.4],
    [6.9, 9.4],
  ] as const) {
    tree(x, z, true);
  }
  return props;
}

/** Cars parked at the kerb. */
export function parkedCars(): Prop[] {
  return [
    { model: "cars/sedan", x: -2.6, z: 0.3, rot: QUARTER, scale: 0.3 },
    { model: "cars/van", x: 5.8, z: -0.3, rot: -QUARTER, scale: 0.3 },
    { model: "cars/suv", x: -0.3, z: 9.6, rot: HALF, scale: 0.3 },
    { model: "cars/delivery", x: -6.6, z: 7.3, rot: QUARTER, scale: 0.3 },
    { model: "cars/sedan", x: 14.6, z: -6.72, rot: QUARTER, scale: 0.3 },
    { model: "cars/suv", x: -13.2, z: -6.72, rot: -QUARTER, scale: 0.3 },
    { model: "cars/van", x: 18.4, z: 0.3, rot: QUARTER, scale: 0.3 },
    { model: "cars/hatchback-sports", x: -19.6, z: 7.3, rot: -QUARTER, scale: 0.3 },
    { model: "cars/taxi", x: 4.6, z: -6.72, rot: QUARTER, scale: 0.3 },
    { model: "cars/truck", x: -11.8, z: 11.72, rot: QUARTER, scale: 0.3 },
    { model: "cars/sedan", x: 8.28, z: 9.4, rot: 0, scale: 0.3 },
  ];
}
