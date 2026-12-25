import * as THREE from "three";
import { carMaterial, loadVehicles } from "./streetModels";
import { VEHICLES, type Vehicle } from "./vehicles";

/** Close up means nearer to the camera than this, in metres. */
export const CLOSE_M = 130;
/** At most this many of a kind are drawn close up. */
const MOST: Record<Vehicle, number> = { sedan: 60, hatch: 40, auv: 60, suv: 40, van: 30, jeepney: 24, bus: 10, bike: 90, courier: 40, tricycle: 40, truck: 16 };

/** Vehicles drawn anew every time: `begin`, then `add` each one, then `end`. One instanced mesh per kind. */
export class Fleet {
  readonly group = new THREE.Group();
  private readonly meshes = new Map<Vehicle, { mesh: THREE.InstancedMesh; color: THREE.InstancedBufferAttribute; seed: THREE.InstancedBufferAttribute }>();

  /** The geometries are taken over (and disposed of); the material stays the caller's. */
  constructor(shape: (v: Vehicle) => THREE.BufferGeometry | undefined, material: THREE.Material, most: (v: Vehicle) => number) {
    for (const v of VEHICLES) {
      const geometry = shape(v), n = most(v);
      if (!geometry) continue;
      const seed = new THREE.InstancedBufferAttribute(new Float32Array(n), 1), color = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
      geometry.setAttribute("seed", seed);
      const mesh = new THREE.InstancedMesh(geometry, material, n);
      mesh.instanceColor = color;
      for (const a of [mesh.instanceMatrix, color, seed]) a.setUsage(THREE.DynamicDrawUsage);
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.receiveShadow = true;
      mesh.raycast = () => {};
      this.meshes.set(v, { mesh, color, seed });
      this.group.add(mesh);
    }
  }

  begin() {
    for (const { mesh } of this.meshes.values()) mesh.count = 0;
  }

  /** False when there is no room. `seed` (0-1) dresses a rider. */
  add(kind: Vehicle, m: THREE.Matrix4, paint: THREE.Color, seed: number): boolean {
    const of = this.meshes.get(kind);
    if (!of || of.mesh.count >= of.mesh.instanceMatrix.count) return false;
    const k = of.mesh.count++;
    of.mesh.setMatrixAt(k, m);
    of.color.setXYZ(k, paint.r, paint.g, paint.b);
    of.seed.setX(k, seed);
    return true;
  }

  end() {
    for (const { mesh, color, seed } of this.meshes.values()) {
      mesh.visible = mesh.count > 0;
      if (mesh.visible) mesh.instanceMatrix.needsUpdate = color.needsUpdate = seed.needsUpdate = true;
    }
  }

  dispose() {
    for (const { mesh } of this.meshes.values()) {
      mesh.geometry.dispose();
      mesh.dispose();
    }
  }
}

/** The detailed vehicles round the camera. Nothing is drawn (and `add` is false) until their models have been fetched. */
export class CloseVehicles {
  readonly group = new THREE.Group();
  private fleet: Fleet | null = null;
  private material: THREE.Material | null = null;
  private asked = false;
  private gone = false;

  /** `lit`: their lamps burn after dark. `parked`: motorbikes without a rider. */
  constructor(private readonly lit: boolean, private readonly parked: boolean, private readonly onReady: () => void = () => {}) {}

  /** Fetches the models, the first time a street comes near. */
  fetch() {
    if (this.asked) return;
    this.asked = true;
    void loadVehicles().then((models) => {
      if (!models) this.asked = false;
      if (!models || this.gone) return;
      this.material = carMaterial(models, this.lit);
      this.fleet = new Fleet((v) => models.shapes.get(this.parked && v === "bike" ? "parkedBike" : v)?.clone(), this.material, (v) => MOST[v] * (this.parked ? 2 : 1));
      this.group.add(this.fleet.group);
      this.onReady();
    });
  }

  begin() {
    this.fleet?.begin();
  }

  add(kind: Vehicle, m: THREE.Matrix4, paint: THREE.Color, seed: number): boolean {
    return this.fleet?.add(kind, m, paint, seed) ?? false;
  }

  end() {
    this.fleet?.end();
  }

  dispose() {
    this.gone = true;
    this.fleet?.dispose();
    this.material?.dispose();
  }
}
