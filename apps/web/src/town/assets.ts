import { Mesh, type AnimationClip, type Material, type MeshStandardMaterial, type Object3D, type Texture } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { clone as cloneSkinned } from "three/addons/utils/SkeletonUtils.js";

export type Model = { scene: Object3D; animations: AnimationClip[] };

const loader = new GLTFLoader();
const cache = new Map<string, Promise<Model>>();

export const kit = (path: string) => `/kit/${path}.glb`;

/** Loads a model once; every later call shares the same download. */
export function load(path: string): Promise<Model> {
  let found = cache.get(path);
  if (!found) {
    found = loader.loadAsync(kit(path)).then((gltf) => {
      gltf.scene.traverse((node) => {
        if (node instanceof Mesh) {
          node.castShadow = true;
          node.receiveShadow = true;
        }
      });
      return { scene: gltf.scene, animations: gltf.animations };
    });
    cache.set(path, found);
  }
  return found;
}

/** A fresh copy that can be placed on its own. Skinned characters need their own skeleton. */
export async function copy(path: string, skinned = false): Promise<Model> {
  const model = await load(path);
  return { scene: skinned ? cloneSkinned(model.scene) : model.scene.clone(), animations: model.animations };
}

/** Roof colours a house can be repainted in: a hue, or "slate" for grey. */
export type Roof = "green" | "blue" | "red" | "teal" | "ochre" | "slate";
const HUES: Record<Exclude<Roof, "green" | "slate">, number> = { blue: 214, red: 8, teal: 184, ochre: 36 };
const painted = new Map<string, Texture>();
const repainted = new Map<string, Material>();

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0), f(8), f(4)];
}

/** The kit's colour map with its green roof swatches repainted. */
function repaint(base: Texture, roof: Roof): Texture {
  const key = `${base.uuid}:${roof}`;
  const found = painted.get(key);
  if (found) return found;
  const image = base.image as HTMLImageElement | ImageBitmap;
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext("2d");
  if (!context) return base;
  context.drawImage(image, 0, 0);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  const data = pixels.data;
  for (let i = 0; i < data.length; i += 4) {
    const [h, s, l] = rgbToHsl((data[i] ?? 0) / 255, (data[i + 1] ?? 0) / 255, (data[i + 2] ?? 0) / 255);
    if (h < 120 || h > 175 || s < 0.3) continue;
    const [r, g, b] = roof === "slate" ? hslToRgb(225, 0.14, l * 0.72) : hslToRgb(HUES[roof as keyof typeof HUES], Math.min(1, s * 1.05), l * 0.96);
    data[i] = Math.round(r * 255);
    data[i + 1] = Math.round(g * 255);
    data[i + 2] = Math.round(b * 255);
  }
  context.putImageData(pixels, 0, 0);
  const texture = base.clone();
  texture.image = canvas;
  texture.needsUpdate = true;
  painted.set(key, texture);
  return texture;
}

/** Gives a copied model its own materials with the roof colour swapped. */
export function paintRoof(object: Object3D, roof: Roof) {
  if (roof === "green") return;
  object.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    const materials = (Array.isArray(node.material) ? node.material : [node.material]).map((m: Material) => {
      const map = (m as MeshStandardMaterial).map;
      if (!map?.image) return m;
      const key = `${m.uuid}:${roof}`;
      let copy = repainted.get(key);
      if (!copy) {
        const fresh = m.clone() as MeshStandardMaterial;
        fresh.map = repaint(map, roof);
        repainted.set(key, fresh);
        copy = fresh;
      }
      return copy;
    });
    node.material = Array.isArray(node.material) ? materials : materials[0];
  });
}
