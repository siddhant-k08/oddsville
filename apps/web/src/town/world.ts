import type { LocationId } from "@oddsville/shared";
import {
  AnimationMixer,
  BoxGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  Fog,
  Group,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Plane,
  PlaneGeometry,
  PointLight,
  Raycaster,
  RingGeometry,
  Scene,
  SRGBColorSpace,
  Timer,
  Vector2,
  Vector3,
  WebGLRenderer,
  type AnimationAction,
  type Object3D,
} from "three";
import { daylight, mix } from "../lib/light";
import { CROSSINGS, isHome, placeFor, PLACES, ROAD_CELLS, standSpots, tileRoads, walkRoute, type PieceName, type Point } from "../lib/map";
import { copy, paintRoof } from "./assets";
import { buildings, parkedCars, PATCHES, streetDetails, trees, type Prop } from "./layout";
import { cameraAt, clampRig, ease, HOME, pan, settled, turn, zoomAt, type Ground, type Rig } from "./rig";

export type Insets = { top: number; right: number; bottom: number; left: number };
export type Resident = { id: string; name: string; location: LocationId; look?: string };

const CHARACTERS: Record<string, string> = {
  mara: "chars/character-female-b",
  dev: "chars/character-male-f",
  priya: "chars/character-female-c",
  wren: "chars/character-female-d",
  juno: "chars/character-male-e",
  hollis: "chars/character-male-b",
};
/** A newcomer wears the character their visitor picked; everyone else their own. */
const modelOf = (id: string, look?: string) => (look ? `chars/${look}` : (CHARACTERS[id] ?? "chars/character-male-b"));
export const portraitOf = (id: string, look?: string) => `/kit/portraits/${modelOf(id, look).split("/")[1]}.png`;

const PIECES: Record<PieceName, string> = {
  straight: "roads/road-straight",
  crossing: "roads/road-crossing",
  crossroad: "roads/road-crossroad",
  intersection: "roads/road-intersection",
  bend: "roads/road-bend",
  end: "roads/road-end",
};

const PERSON_SCALE = 0.56;
const WALK_SPEED = 1.1;
const BUBBLE_MS = 7000;
const MAX_BUBBLES = 3;
/** How quickly the camera catches up with where it is going, per second. */
const CATCH_UP = 12;
/** Keyboard movement, as a share of the view's distance per second, and turning in radians per second. */
const KEY_SPEED = 0.7;
const KEY_TURN = 1.6;
const SUN_OFFSET = new Vector3(-9, 20, 10);
/** What the camera keeps in view at its resting zoom. */
const CORE = { x: 6.6, z0: -6.2, z1: 6.8, y: 1.2 };
/** On a narrow screen the camera keeps only the centre: square, shops, market and park. */
const NARROW_CORE = { x: 4.6, z0: -5.8, z1: 6.4, y: 1.2 };

const DAY = { sky: "#cde6f2", hemi: "#ffffff", ground: "#7f9a5a", sun: "#fff4e0" };
const NIGHT = { sky: "#1a2340", hemi: "#6f82c4", ground: "#22283a", sun: "#9fb4ff" };

type Actor = {
  id: string;
  name: string;
  location: LocationId;
  root: Group;
  mixer?: AnimationMixer;
  idle?: AnimationAction;
  walk?: AnimationAction;
  route: Point[];
  speed: number;
  pill: HTMLButtonElement;
  width: number;
  /** Which doorstep is theirs when they are at home. */
  slot: number;
};

type Bubble = { actor: Actor; el: HTMLDivElement; until: number };

type Options = { onSelect: (id: string) => void; reducedMotion: boolean };

const material = (color: string) => new MeshStandardMaterial({ color, roughness: 0.95 });

function place(object: Object3D, { x, z, rot = 0, scale = 1 }: Omit<Prop, "model">) {
  object.position.set(x, 0, z);
  object.rotation.y = rot;
  object.scale.setScalar(scale);
  return object;
}

/** The whole 3D town: scenery, residents walking between places, names and speech over the canvas. */
export class TownWorld {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(28, 1, 0.5, 400);
  private readonly timer = new Timer();
  private readonly hemi = new HemisphereLight(DAY.hemi, DAY.ground, 1.6);
  private readonly sun = new DirectionalLight(DAY.sun, 2.3);
  private readonly lamps: PointLight[] = [];
  private readonly actors = new Map<string, Actor>();
  private readonly bubbles: Bubble[] = [];
  private readonly placeTags: { el: HTMLDivElement; at: Vector3 }[] = [];
  private readonly cars: { root: Object3D; speed: number }[] = [];
  private readonly ring: Mesh;
  private insets: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
  private fitInsets: Insets = this.insets;
  private fit = 40;
  /** Where the camera is, and where it is heading; drags move both, keys and the wheel only the goal. */
  private rig: Rig = HOME;
  private goal: Rig = HOME;
  private readonly keys = new Set<string>();
  private selected: string | null = null;
  private tickMs = 50_000;
  private frame = 0;
  private disposed = false;
  private readonly resize: ResizeObserver;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly overlay: HTMLElement,
    private readonly options: Options,
  ) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.scene.background = new Color(DAY.sky);
    this.scene.fog = new Fog(DAY.sky, 55, 120);

    this.sun.position.copy(SUN_OFFSET);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    Object.assign(this.sun.shadow.camera, { left: -24, right: 24, top: 24, bottom: -24, near: 1, far: 70 });
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = 0.02;
    this.scene.add(this.hemi, this.sun, this.sun.target);

    this.ring = new Mesh(new RingGeometry(0.15, 0.2, 32), new MeshStandardMaterial({ color: "#ffc53d", emissive: "#ffb000", emissiveIntensity: 0.4 }));
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.visible = false;
    this.scene.add(this.ring);

    this.buildGround();
    void this.buildModels();
    this.buildTags();
    this.bindControls();
    this.resize = new ResizeObserver(() => this.layout());
    this.resize.observe(canvas);
    this.layout();
    this.setClock(12 * 60);
    this.renderer.setAnimationLoop(() => this.render());
  }

  // ---- scenery ----

  private buildGround() {
    const ground = new Mesh(new PlaneGeometry(400, 400), material("#8cca62"));
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.scene.add(ground);
    for (const p of PATCHES) {
      const patch = new Mesh(new PlaneGeometry(p.x1 - p.x0, p.z1 - p.z0), material(p.color));
      patch.rotation.x = -Math.PI / 2;
      patch.position.set((p.x0 + p.x1) / 2, 0.004 + (p.y ?? 0), (p.z0 + p.z1) / 2);
      patch.receiveShadow = true;
      this.scene.add(patch);
    }
    // Rolling hills on the horizon
    const hill = material("#79b553");
    for (const [x, z, r, h] of [
      [-60, -70, 30, 9],
      [-15, -85, 34, 12],
      [35, -75, 30, 10],
      [80, -40, 28, 8],
      [-85, -20, 26, 7],
      [75, 30, 30, 7],
      [-75, 40, 30, 8],
    ] as const) {
      const mound = new Mesh(new CylinderGeometry(r * 0.55, r, h, 24), hill);
      mound.position.set(x, h / 2 - 0.5, z);
      this.scene.add(mound);
    }
    this.buildFountain();
    this.buildPond();
    this.buildFlag();
    this.buildShelter();
  }

  private buildFountain() {
    const group = new Group();
    const stone = material("#e8ecf4");
    const water = new MeshStandardMaterial({ color: "#58b6ee", roughness: 0.3 });
    const basin = new Mesh(new CylinderGeometry(0.66, 0.7, 0.16, 40), stone);
    basin.position.y = 0.08;
    const pool = new Mesh(new CylinderGeometry(0.57, 0.57, 0.02, 40), water);
    pool.position.y = 0.165;
    const column = new Mesh(new CylinderGeometry(0.06, 0.09, 0.5, 16), stone);
    column.position.y = 0.4;
    const bowl = new Mesh(new CylinderGeometry(0.2, 0.1, 0.08, 24), stone);
    bowl.position.y = 0.62;
    const jet = new Mesh(new CylinderGeometry(0.05, 0.12, 0.18, 16), water);
    jet.position.y = 0.73;
    group.add(basin, pool, column, bowl, jet);
    group.traverse((m) => {
      m.castShadow = true;
      m.receiveShadow = true;
    });
    group.position.set(0, 0, -2.6);
    this.scene.add(group);
  }

  private buildPond() {
    const rim = new Mesh(new CylinderGeometry(1.72, 1.78, 0.07, 56), material("#eef1f7"));
    rim.position.set(4.3, 0.035, 4);
    const water = new Mesh(new CylinderGeometry(1.58, 1.58, 0.075, 56), new MeshStandardMaterial({ color: "#6cc0f0", roughness: 0.25 }));
    water.position.set(4.3, 0.04, 4);
    rim.receiveShadow = water.receiveShadow = true;
    this.scene.add(rim, water);
  }

  private buildFlag() {
    const pole = new Mesh(new CylinderGeometry(0.018, 0.022, 1.25, 8), material("#d9dde6"));
    pole.position.set(0.62, 0.625, -4.35);
    const flag = new Mesh(new BoxGeometry(0.4, 0.22, 0.02), material("#e2483d"));
    flag.position.set(0.82, 1.12, -4.35);
    pole.castShadow = flag.castShadow = true;
    this.scene.add(pole, flag);
  }

  private buildShelter() {
    const glass = new MeshStandardMaterial({ color: "#cfe6f5", transparent: true, opacity: 0.55, roughness: 0.1 });
    const frame = material("#3b4256");
    const back = new Mesh(new BoxGeometry(0.03, 0.32, 0.62), glass);
    back.position.set(-0.9, 0.17, 4.55);
    const roof = new Mesh(new BoxGeometry(0.28, 0.03, 0.7), frame);
    roof.position.set(-0.8, 0.345, 4.55);
    const bench = new Mesh(new BoxGeometry(0.12, 0.05, 0.5), frame);
    bench.position.set(-0.84, 0.09, 4.55);
    for (const m of [back, roof, bench]) m.castShadow = true;
    this.scene.add(back, roof, bench);
  }

  private async buildModels() {
    const props: Prop[] = [
      ...tileRoads(ROAD_CELLS, CROSSINGS).map((t) => ({ model: PIECES[t.piece], x: t.x, z: t.z, rot: (t.quarters * Math.PI) / 2 })),
      ...buildings(),
      ...streetDetails(),
      ...trees(),
      ...parkedCars(),
    ];
    // Far props skip shadows: the shadow map only covers the town.
    await Promise.all(
      props.map(async (prop) => {
        const { scene } = await copy(prop.model);
        if (prop.roof) paintRoof(scene, prop.roof);
        const far = Math.abs(prop.x) > 22 || prop.z < -22 || prop.z > 24;
        if (far) scene.traverse((m) => (m.castShadow = false));
        this.scene.add(place(scene, prop));
      }),
    );
    for (const [model, z, speed, rot] of [
      ["cars/taxi", 0.22, 1.25, Math.PI / 2],
      ["cars/hatchback-sports", -0.22, -1.05, -Math.PI / 2],
      ["cars/truck", 6.78, -0.9, -Math.PI / 2],
      ["cars/van", -7.22, -1.0, -Math.PI / 2],
      ["cars/suv", 11.78, -0.85, -Math.PI / 2],
      ["cars/sedan", 12.22, 1.1, Math.PI / 2],
    ] as const) {
      const { scene } = await copy(model);
      place(scene, { x: speed > 0 ? -12 : 9, z, rot, scale: 0.3 });
      this.scene.add(scene);
      this.cars.push({ root: scene, speed });
    }
    for (const [x, z] of [
      [0, -1.6],
      [-3.9, -0.9],
      [3.3, -0.9],
      [-3.7, 3.2],
      [4.3, 1.9],
      [-0.7, 4.2],
    ] as const) {
      const lamp = new PointLight("#ffc874", 0, 5, 1.6);
      lamp.position.set(x, 0.9, z);
      this.lamps.push(lamp);
      this.scene.add(lamp);
    }
    this.setClock(this.minute);
  }

  private buildTags() {
    for (const place of Object.values(PLACES)) {
      const el = document.createElement("div");
      el.className = "place-tag";
      el.textContent = place.name;
      this.overlay.append(el);
      this.placeTags.push({ el, at: new Vector3(place.label.x, place.label.y, place.label.z) });
    }
  }

  // ---- time of day ----

  private minute = 12 * 60;

  setClock(minute: number) {
    this.minute = minute;
    const day = daylight(minute);
    const sky = mix(NIGHT.sky, DAY.sky, day);
    (this.scene.background as Color).set(sky);
    this.scene.fog?.color.set(sky);
    this.hemi.color.set(mix(NIGHT.hemi, DAY.hemi, day));
    this.hemi.groundColor.set(mix(NIGHT.ground, DAY.ground, day));
    this.hemi.intensity = 0.55 + day * 1.05;
    this.sun.color.set(mix(NIGHT.sun, DAY.sun, day));
    this.sun.intensity = 0.45 + day * 1.85;
    for (const lamp of this.lamps) lamp.intensity = (1 - day) * 2.4;
    this.overlay.dataset.night = day < 0.5 ? "true" : "false";
  }

  // ---- residents ----

  setTickMs(ms: number) {
    this.tickMs = ms;
  }

  setResidents(residents: Resident[]) {
    // A newcomer who left town leaves the map too.
    const present = new Set(residents.map((r) => r.id));
    for (const [id, actor] of this.actors) {
      if (present.has(id)) continue;
      this.scene.remove(actor.root);
      actor.mixer?.stopAllAction();
      actor.pill.remove();
      for (const bubble of this.bubbles.filter((b) => b.actor === actor)) {
        bubble.el.remove();
        this.bubbles.splice(this.bubbles.indexOf(bubble), 1);
      }
      this.actors.delete(id);
    }
    for (const resident of residents) {
      const actor = this.actors.get(resident.id);
      if (!actor) {
        this.addActor(resident);
        continue;
      }
      if (actor.location === resident.location) continue;
      const from = actor.location;
      actor.location = resident.location;
      const lane = 0.22 + (resident.id.charCodeAt(0) % 3) * 0.06;
      const route = walkRoute(placeFor(from, actor.slot), placeFor(resident.location, actor.slot), lane);
      // Starts from wherever they stand now.
      route[0] = { x: actor.root.position.x, z: actor.root.position.z };
      if (this.options.reducedMotion) {
        actor.route = [];
        continue;
      }
      actor.route = route;
      const length = route.reduce((sum, p, i) => (i === 0 ? 0 : sum + Math.hypot(p.x - (route[i - 1]?.x ?? p.x), p.z - (route[i - 1]?.z ?? p.z))), 0);
      // Never still walking when the next tick could move them again.
      actor.speed = Math.max(WALK_SPEED, length / ((this.tickMs * 0.7) / 1000));
      this.play(actor, "walk");
    }
  }

  private addActor({ id, name, location, look }: Resident) {
    const root = new Group();
    const taken = new Set([...this.actors.values()].map((a) => a.slot));
    let slot = 0;
    while (taken.has(slot)) slot++;
    const spot = placeFor(location, slot).stand;
    root.position.set(spot.x, 0, spot.z);
    root.userData.residentId = id;
    this.scene.add(root);
    const pill = document.createElement("button");
    pill.type = "button";
    pill.className = "name-pill";
    pill.textContent = name;
    pill.addEventListener("click", () => this.options.onSelect(id));
    this.overlay.append(pill);
    const actor: Actor = { id, name, location, root, route: [], speed: WALK_SPEED, pill, width: 0, slot };
    this.actors.set(id, actor);
    void copy(modelOf(id, look), true).then(({ scene, animations }) => {
      if (this.disposed) return;
      scene.scale.setScalar(PERSON_SCALE);
      scene.traverse((node) => (node.userData.residentId = id));
      root.add(scene);
      actor.mixer = new AnimationMixer(scene);
      const clip = (name: string) => animations.find((a) => a.name === name);
      const idle = clip("idle");
      const walk = clip("walk");
      if (idle) actor.idle = actor.mixer.clipAction(idle);
      if (walk) actor.walk = actor.mixer.clipAction(walk);
      // Not everyone breathes in step.
      if (actor.idle) {
        actor.idle.play().setEffectiveTimeScale(0.8 + Math.random() * 0.4);
        actor.idle.time = Math.random() * 2;
      }
      if (actor.route.length > 0) this.play(actor, "walk");
    });
  }

  private play(actor: Actor, state: "walk" | "idle") {
    const next = state === "walk" ? actor.walk : actor.idle;
    const other = state === "walk" ? actor.idle : actor.walk;
    if (!next || next.isRunning()) return;
    next.reset().play();
    if (other) next.crossFadeFrom(other, 0.25, false);
  }

  /** Shows a line over a resident's head for a few seconds. */
  say(residentId: string, text: string) {
    const actor = this.actors.get(residentId);
    if (!actor) return;
    const el = document.createElement("div");
    el.className = "bubble";
    const who = document.createElement("strong");
    who.textContent = `${actor.name}: `;
    el.append(who, text);
    this.overlay.append(el);
    this.bubbles.push({ actor, el, until: performance.now() + BUBBLE_MS });
    while (this.bubbles.length > MAX_BUBBLES) this.bubbles.shift()?.el.remove();
  }

  select(id: string | null) {
    this.selected = id;
    for (const actor of this.actors.values()) actor.pill.classList.toggle("is-selected", actor.id === id);
  }

  // ---- camera ----

  /**
   * Centres the town in the space the panels leave free. `fitTo` sets the zoom from another free space,
   * so a sheet sliding over a phone screen moves the town up without shrinking it.
   */
  setInsets(insets: Insets, fitTo: Insets = insets) {
    this.insets = insets;
    this.fitInsets = fitTo;
    this.layout();
  }

  resetView() {
    this.goal = HOME;
  }

  private layout() {
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    if (width === 0 || height === 0) return;
    this.renderer.setSize(width, height, false);
    this.offset(this.fitInsets, width, height);
    this.fit = this.fitDistance(width, height);
    this.offset(this.insets, width, height);
    this.placeCamera();
    for (const actor of this.actors.values()) actor.width = 0;
  }

  /** Moves the centre of the picture to the middle of the free space. */
  private offset({ top, right, bottom, left }: Insets, width: number, height: number) {
    const ax = Math.abs(left - right);
    const ay = Math.abs(top - bottom);
    this.camera.aspect = (width + ax) / (height + ay);
    this.camera.setViewOffset(width + ax, height + ay, left > right ? 0 : ax, top > bottom ? 0 : ay, width, height);
    this.camera.updateProjectionMatrix();
  }

  private fitDistance(width: number, height: number) {
    const { top, right, bottom, left } = this.fitInsets;
    const free = { x0: left + 12, x1: width - right - 12, y0: top + 12, y1: height - bottom - 12 };
    const core = free.x1 - free.x0 < 640 ? NARROW_CORE : CORE;
    const corners = [core.x, -core.x].flatMap((x) => [core.z0, core.z1].flatMap((z) => [0, core.y].map((y) => new Vector3(x, y, z))));
    const fits = (distance: number) => {
      this.aim(HOME, distance);
      return corners.every((corner) => {
        const p = corner.clone().project(this.camera);
        const x = ((p.x + 1) / 2) * width;
        const y = ((1 - p.y) / 2) * height;
        return x >= free.x0 && x <= free.x1 && y >= free.y0 && y <= free.y1;
      });
    };
    let near = 4;
    let far = 160;
    for (let i = 0; i < 30; i++) {
      const mid = (near + far) / 2;
      if (fits(mid)) far = mid;
      else near = mid;
    }
    return far;
  }

  private aim(rig: Rig, distance: number) {
    const at = cameraAt(rig, distance);
    this.camera.position.set(at.x, at.y, at.z);
    this.camera.lookAt(rig.x, 0, rig.z);
    this.camera.updateMatrixWorld();
  }

  private placeCamera() {
    const distance = this.fit * this.rig.zoom;
    this.aim(this.rig, distance);
    // The haze starts past what is in view, however far the camera stands.
    if (this.scene.fog instanceof Fog) {
      this.scene.fog.near = distance * 1.35;
      this.scene.fog.far = distance * 3.2;
    }
    // The sun's shadows follow the view across the map.
    this.sun.position.set(this.rig.x + SUN_OFFSET.x, SUN_OFFSET.y, this.rig.z + SUN_OFFSET.z);
    this.sun.target.position.set(this.rig.x, 0, this.rig.z);
    this.sun.target.updateMatrixWorld();
  }

  /** Moves both where the camera is and where it is going, so a drag follows the hand exactly. */
  private steer(change: (rig: Rig) => Rig) {
    this.rig = change(this.rig);
    this.goal = change(this.goal);
    this.placeCamera();
  }

  /** World units per screen pixel at the target's depth. */
  private unitsPerPixel() {
    const distance = this.fit * this.rig.zoom;
    const fov = (this.camera.fov * Math.PI) / 180;
    return (2 * distance * Math.tan(fov / 2)) / Math.max(1, this.canvas.clientHeight);
  }

  /** Pans so the ground under the pointer moves with it. */
  private drag(dx: number, dy: number) {
    const k = this.unitsPerPixel();
    this.steer((rig) => pan(rig, -dx * k, (dy * k) / Math.sin(rig.pitch)));
  }

  /** The point on the ground under a screen position, if the ray meets the ground. */
  private groundAt(clientX: number, clientY: number): Ground | undefined {
    const rect = this.canvas.getBoundingClientRect();
    const point = new Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(point, this.camera);
    const hit = this.raycaster.ray.intersectPlane(new Plane(new Vector3(0, 1, 0), 0), new Vector3());
    return hit ? { x: hit.x, z: hit.z } : undefined;
  }

  private bindControls() {
    const pointers = new Map<number, { x: number; y: number; mode: "pan" | "turn" }>();
    let moved = 0;
    let pair: { spread: number; angle: number; x: number; y: number } | undefined;
    const canvas = this.canvas;
    const twoFingers = () => {
      const [a = { x: 0, y: 0 }, b = { x: 0, y: 0 }] = [...pointers.values()];
      return { spread: Math.hypot(a.x - b.x, a.y - b.y), angle: Math.atan2(b.y - a.y, b.x - a.x), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    };

    canvas.addEventListener("contextmenu", (e) => e.preventDefault());
    canvas.addEventListener("pointerdown", (e) => {
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // A pointer the browser no longer tracks; the drag still works while it stays over the canvas.
      }
      // Right button, or left with Shift or Alt for trackpads, turns the view; everything else pans.
      const mode = e.button === 2 || (e.button === 0 && (e.shiftKey || e.altKey)) ? "turn" : "pan";
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, mode });
      if (pointers.size === 1) moved = 0;
      pair = pointers.size === 2 ? twoFingers() : undefined;
      canvas.dataset.dragging = mode;
    });
    canvas.addEventListener("pointermove", (e) => {
      const last = pointers.get(e.pointerId);
      if (!last) return;
      const dx = e.clientX - last.x;
      const dy = e.clientY - last.y;
      moved += Math.abs(dx) + Math.abs(dy);
      last.x = e.clientX;
      last.y = e.clientY;
      if (pointers.size >= 2) {
        // Two fingers: move the middle to pan, spread to zoom about it, twist to turn.
        const now = twoFingers();
        if (pair) {
          this.drag(now.x - pair.x, now.y - pair.y);
          const toward = this.groundAt(now.x, now.y);
          if (now.spread > 0) this.steer((rig) => zoomAt(rig, pair ? pair.spread / now.spread : 1, toward));
          this.steer((rig) => turn(rig, now.angle - (pair?.angle ?? now.angle), 0));
        }
        pair = now;
        return;
      }
      if (last.mode === "turn") this.steer((rig) => turn(rig, -dx * 0.006, dy * 0.004));
      else this.drag(dx, dy);
    });
    const release = (e: PointerEvent) => {
      const was = pointers.get(e.pointerId);
      if (!pointers.delete(e.pointerId)) return;
      pair = pointers.size === 2 ? twoFingers() : undefined;
      if (pointers.size === 0) delete canvas.dataset.dragging;
      if (pointers.size === 0 && moved < 5 && e.type === "pointerup" && was?.mode === "pan") this.pick(e);
    };
    canvas.addEventListener("pointerup", release);
    canvas.addEventListener("pointercancel", release);
    canvas.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const toward = this.groundAt(e.clientX, e.clientY);
        this.goal = zoomAt(this.goal, Math.exp(e.deltaY * 0.0015), toward);
      },
      { passive: false },
    );
    canvas.addEventListener("dblclick", () => this.resetView());

    // Keys move the view while held, unless someone is typing.
    const typing = (target: EventTarget | null) =>
      target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
    const KEYS = new Set(["w", "a", "s", "d", "q", "e", "arrowup", "arrowdown", "arrowleft", "arrowright", "=", "+", "-"]);
    this.onKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if (!KEYS.has(key) || e.ctrlKey || e.metaKey || typing(e.target)) return;
      e.preventDefault();
      this.keys.add(key);
    };
    this.onKeyUp = (e: KeyboardEvent) => this.keys.delete(e.key.toLowerCase());
    this.onBlur = () => this.keys.clear();
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("blur", this.onBlur);
  }

  private onKeyDown?: (e: KeyboardEvent) => void;
  private onKeyUp?: (e: KeyboardEvent) => void;
  private onBlur?: () => void;

  /** Applies held keys to where the camera is going, then moves the camera part of the way there. */
  private moveCamera(dt: number) {
    if (this.keys.size > 0) {
      const held = (...names: string[]) => (names.some((n) => this.keys.has(n)) ? 1 : 0);
      const step = this.fit * this.goal.zoom * KEY_SPEED * dt;
      const right = held("d", "arrowright") - held("a", "arrowleft");
      const forward = held("w", "arrowup") - held("s", "arrowdown");
      const spin = held("q") - held("e");
      const zoom = held("-") - held("=", "+");
      this.goal = turn(pan(this.goal, right * step, forward * step), spin * KEY_TURN * dt, 0);
      if (zoom !== 0) this.goal = zoomAt(this.goal, Math.exp(zoom * dt * 1.2));
    }
    if (settled(this.rig, this.goal)) return;
    this.rig = this.options.reducedMotion ? this.goal : clampRig(ease(this.rig, this.goal, 1 - Math.exp(-CATCH_UP * dt)));
    this.placeCamera();
  }

  private readonly raycaster = new Raycaster();

  private pick(e: PointerEvent) {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width) return;
    const point = new Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(point, this.camera);
    const roots = [...this.actors.values()].map((a) => a.root);
    const hit = this.raycaster.intersectObjects(roots, true)[0];
    const id = hit?.object.userData.residentId;
    if (typeof id === "string") this.options.onSelect(id);
  }

  // ---- every frame ----

  private render() {
    if (this.disposed) return;
    this.timer.update();
    const dt = Math.min(this.timer.getDelta(), 0.1);
    this.frame++;
    this.moveCamera(dt);
    this.moveCars(dt);
    this.moveActors(dt);
    this.renderer.render(this.scene, this.camera);
    this.drawOverlay();
  }

  private moveCars(dt: number) {
    if (this.options.reducedMotion) return;
    for (const car of this.cars) {
      car.root.position.x += car.speed * dt;
      if (car.root.position.x > 22) car.root.position.x = -22;
      if (car.root.position.x < -22) car.root.position.x = 22;
    }
  }

  private moveActors(dt: number) {
    const standing = new Map<LocationId, Actor[]>();
    for (const actor of this.actors.values()) {
      actor.mixer?.update(dt);
      if (actor.route.length > 1) {
        let budget = actor.speed * dt;
        while (budget > 0 && actor.route.length > 1) {
          const next = actor.route[1] as Point;
          const dx = next.x - actor.root.position.x;
          const dz = next.z - actor.root.position.z;
          const gap = Math.hypot(dx, dz);
          if (gap <= budget) {
            actor.root.position.set(next.x, 0, next.z);
            actor.route.shift();
            budget -= gap;
          } else {
            actor.root.position.x += (dx / gap) * budget;
            actor.root.position.z += (dz / gap) * budget;
            actor.root.rotation.y = Math.atan2(dx, dz);
            budget = 0;
          }
        }
        if (actor.route.length <= 1) {
          actor.route = [];
          this.play(actor, "idle");
        }
        continue;
      }
      const group = standing.get(actor.location) ?? [];
      group.push(actor);
      standing.set(actor.location, group);
    }
    // People who have arrived shuffle into a neat row, facing the camera.
    for (const [location, group] of standing) {
      group.sort((a, b) => a.id.localeCompare(b.id));
      const spots = isHome(location) ? group.map((a) => placeFor(location, a.slot).stand) : standSpots(location, group.length);
      group.forEach((actor, i) => {
        const spot = spots[i] as Point;
        const ease = this.options.reducedMotion ? 1 : Math.min(1, dt * 4);
        actor.root.position.x += (spot.x - actor.root.position.x) * ease;
        actor.root.position.z += (spot.z - actor.root.position.z) * ease;
        actor.root.rotation.y += (0 - actor.root.rotation.y) * ease;
      });
    }
    const chosen = this.selected ? this.actors.get(this.selected) : undefined;
    this.ring.visible = chosen !== undefined;
    if (chosen) this.ring.position.set(chosen.root.position.x, 0.03, chosen.root.position.z);
  }

  private screen(at: Vector3) {
    const p = at.clone().project(this.camera);
    return { x: ((p.x + 1) / 2) * this.canvas.clientWidth, y: ((1 - p.y) / 2) * this.canvas.clientHeight, behind: p.z > 1 };
  }

  private drawOverlay() {
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    const show = (el: HTMLElement, x: number, y: number) => {
      const visible = x > -80 && x < width + 80 && y > -40 && y < height + 40;
      el.style.visibility = visible ? "visible" : "hidden";
      if (visible) el.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0) translate(-50%, -50%)`;
    };
    for (const tag of this.placeTags) {
      const p = this.screen(tag.at);
      show(tag.el, p.x, p.behind ? -999 : p.y);
    }
    // Name pills: one row per place for those standing there, one each for walkers.
    const rows = new Map<LocationId, Actor[]>();
    for (const actor of this.actors.values()) {
      if (actor.width === 0) actor.width = actor.pill.offsetWidth;
      if (actor.route.length > 0 || isHome(actor.location)) {
        const p = this.screen(new Vector3(actor.root.position.x, 0, actor.root.position.z));
        show(actor.pill, p.x, p.y + 15);
        continue;
      }
      rows.set(actor.location, [...(rows.get(actor.location) ?? []), actor]);
    }
    for (const [location, group] of rows) {
      group.sort((a, b) => a.id.localeCompare(b.id));
      const stand = PLACES[location].stand;
      const p = this.screen(new Vector3(stand.x, 0, stand.z));
      const gap = 4;
      const total = group.reduce((sum, a) => sum + a.width, 0) + gap * (group.length - 1);
      let x = p.x - total / 2;
      for (const actor of group) {
        show(actor.pill, x + actor.width / 2, p.y + 16);
        x += actor.width + gap;
      }
    }
    this.drawBubbles(width);
  }

  private drawBubbles(width: number) {
    const now = performance.now();
    for (let i = this.bubbles.length - 1; i >= 0; i--) {
      const bubble = this.bubbles[i] as Bubble;
      if (bubble.until < now) {
        bubble.el.remove();
        this.bubbles.splice(i, 1);
      }
    }
    const placed: { x0: number; x1: number; y0: number; y1: number }[] = [];
    const { top, right, left } = this.insets;
    for (const bubble of [...this.bubbles].reverse()) {
      const head = this.screen(new Vector3(bubble.actor.root.position.x, 0.6, bubble.actor.root.position.z));
      const w = bubble.el.offsetWidth;
      const h = bubble.el.offsetHeight;
      const x0 = Math.max(left + 8, Math.min(width - right - 8 - w, head.x - w / 2));
      let y0 = head.y - h - 10;
      // Newer bubbles keep their place; older ones step up out of the way.
      for (const other of placed) {
        const overlapX = x0 < other.x1 + 6 && x0 + w > other.x0 - 6;
        const overlapY = y0 < other.y1 + 6 && y0 + h > other.y0 - 6;
        if (overlapX && overlapY) y0 = other.y0 - h - 8;
      }
      y0 = Math.max(top + 8, y0);
      placed.push({ x0, x1: x0 + w, y0, y1: y0 + h });
      bubble.el.style.transform = `translate3d(${Math.round(x0)}px, ${Math.round(y0)}px, 0)`;
      bubble.el.style.setProperty("--tail", `${Math.round(Math.max(14, Math.min(w - 14, head.x - x0)))}px`);
    }
  }

  dispose() {
    this.disposed = true;
    this.renderer.setAnimationLoop(null);
    this.resize.disconnect();
    if (this.onKeyDown) window.removeEventListener("keydown", this.onKeyDown);
    if (this.onKeyUp) window.removeEventListener("keyup", this.onKeyUp);
    if (this.onBlur) window.removeEventListener("blur", this.onBlur);
    this.renderer.dispose();
    this.overlay.replaceChildren();
  }
}
