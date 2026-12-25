import * as THREE from "three";

const CELL_M = 120;
const one = new THREE.Matrix4(), tone = new THREE.Color();

/** Set when something that casts a shadow came or went; <StaticShadows/> then draws the shadow map again. */
export const shadowsStale = { value: false };

/**
 * Small things standing about a whole district (thousands), of which only those near the camera are drawn: one
 * instanced mesh, filled again as the camera moves on. The full list stays in plain arrays, sorted into squares.
 */
export class NearInstances {
  readonly mesh: THREE.InstancedMesh;
  private readonly matrices: number[] = [];
  private readonly colors: number[] = [];
  private readonly extras: number[] = [];
  private readonly cells = new Map<string, number[]>();
  private readonly extra: THREE.InstancedBufferAttribute | null;

  /** `extra`: an instanced attribute with up to four numbers of its own, by name. */
  constructor(geometry: THREE.BufferGeometry, material: THREE.Material, private readonly max: number, readonly reach: number, extra?: { name: string; size: number }) {
    this.mesh = new THREE.InstancedMesh(geometry, material, max);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3);
    this.extra = extra ? new THREE.InstancedBufferAttribute(new Float32Array(max * extra.size), extra.size) : null;
    if (extra && this.extra) geometry.setAttribute(extra.name, this.extra);
    this.mesh.count = 0;
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.raycast = () => {};
  }

  get length(): number {
    return this.matrices.length / 16;
  }

  add(m: THREE.Matrix4, color: THREE.Color, ...extra: number[]) {
    const i = this.length;
    for (const v of m.elements) this.matrices.push(v);
    this.colors.push(color.r, color.g, color.b);
    if (this.extra) for (let k = 0; k < this.extra.itemSize; k++) this.extras.push(extra[k] ?? 0);
    const key = `${Math.floor(m.elements[12] / CELL_M)},${Math.floor(m.elements[14] / CELL_M)}`;
    const cell = this.cells.get(key);
    if (cell) cell.push(i);
    else this.cells.set(key, [i]);
  }

  /** Draws what lies within reach of the point, the nearest squares first, leaving out what `taken` draws in another way. */
  fill(x: number, z: number, scale = 1, taken?: (m: THREE.Matrix4, color: THREE.Color) => boolean) {
    const reach = this.reach * scale;
    const near: [number, number[]][] = [];
    const cx = Math.floor(x / CELL_M), cz = Math.floor(z / CELL_M), n = Math.ceil(reach / CELL_M);
    for (let i = -n; i <= n; i++) {
      for (let j = -n; j <= n; j++) {
        const cell = this.cells.get(`${cx + i},${cz + j}`);
        const d = Math.hypot((cx + i + 0.5) * CELL_M - x, (cz + j + 0.5) * CELL_M - z);
        if (cell && d < reach + CELL_M * 0.7) near.push([d, cell]);
      }
    }
    near.sort((a, b) => a[0] - b[0]);
    const to = this.mesh.instanceMatrix.array, tint = this.mesh.instanceColor?.array;
    const size = this.extra?.itemSize ?? 0;
    let k = 0;
    for (const [, cell] of near) {
      for (const i of cell) {
        if (k >= this.max) break;
        if (taken?.(one.fromArray(this.matrices, i * 16), tone.fromArray(this.colors, i * 3))) continue;
        for (let e = 0; e < 16; e++) to[k * 16 + e] = this.matrices[i * 16 + e];
        if (tint) for (let e = 0; e < 3; e++) tint[k * 3 + e] = this.colors[i * 3 + e];
        if (this.extra) for (let e = 0; e < size; e++) this.extra.array[k * size + e] = this.extras[i * size + e];
        k++;
      }
    }
    this.mesh.count = k;
    this.mesh.visible = k > 0;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    if (this.extra) this.extra.needsUpdate = true;
    if (this.mesh.castShadow) shadowsStale.value = true;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.dispose();
  }
}

/** Where the camera looks at the ground, in a group's own metres, not further ahead than `most`. */
export function lookedAt(camera: THREE.Camera, group: THREE.Object3D, ground: (x: number, z: number) => number, most: number): { x: number; z: number; up: number } {
  const dir = camera.getWorldDirection(new THREE.Vector3());
  const eye = group.worldToLocal(camera.position.clone());
  const up = eye.y - ground(eye.x, eye.z);
  const flat = Math.hypot(dir.x, dir.z) || 1;
  const ahead = Math.min(most, dir.y < -0.02 ? (up / -dir.y) * flat : most);
  return { x: eye.x + (dir.x / flat) * ahead, z: eye.z + (dir.z / flat) * ahead, up };
}

/** A repeatable stream of random numbers, 0 to 1. */
export function dice(seed: number): () => number {
  let s = (Math.floor(Math.abs(seed)) * 2654435761 + 1013904223) >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
