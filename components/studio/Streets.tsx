"use client";

import { useFrame, type ThreeEvent } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import * as THREE from "three";
import { centroid } from "@/lib/city";
import { FootprintRaster, type NamedFootprint } from "./buildingIndex";
import type { BuildingHover } from "./CityStudio";
import type { Ground } from "./ground";
import { anchorsOf, BESIDE_M, describeStreet, PAVEMENT_M, StreetIndex, type Anchor, type Street } from "./streetData";

/**
 * The names of the streets of the open district. Names lie along their street, where the street can be seen
 * between the buildings: main roads from far, small streets as the camera comes near. The street under the
 * mouse lights up from end to end; a click or a tap (phones have no hover) keeps it lit (`picked`).
 * Stands in the group of the metro origin, with heights above the sea.
 */
export default function Streets({ streets, ground, buildings, names, picked, layer, labelEls, onHover, onPick }: {
  streets: Street[];
  ground: Ground;
  /** Footprints in metres from the metro origin: what hides a street. */
  buildings: NamedFootprint[];
  /** Write the names on the streets. */
  names: boolean;
  picked: Street | null;
  /** The element over the canvas that holds the names. */
  layer: RefObject<HTMLDivElement | null>;
  /** Labels of the listed towers, which the names keep clear of. */
  labelEls: RefObject<Map<string, HTMLDivElement>>;
  onHover: BuildingHover;
  onPick: (s: Street) => void;
}) {
  const index = useMemo(() => new StreetIndex(streets), [streets]);
  const [hovered, setHovered] = useState<Street | null>(null);
  const target = useMemo(() => new StreetTarget(index, ground), [index, ground]);

  const hover = (e: ThreeEvent<PointerEvent>) => {
    if (e.nativeEvent.pointerType === "touch" || e.nativeEvent.buttons) return;
    e.stopPropagation();
    setHovered(target.street);
    onHover(target.street && describeStreet(target.street), e.nativeEvent.clientX, e.nativeEvent.clientY);
  };
  const leave = (e: ThreeEvent<PointerEvent>) => {
    setHovered(null);
    onHover(null, e.nativeEvent.clientX, e.nativeEvent.clientY);
  };
  const pick = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 5 || !target.street) return; // a drag to rotate, not a click
    e.stopPropagation();
    onPick(target.street);
  };

  return (
    <>
      <primitive object={target} onPointerMove={hover} onPointerOut={leave} onClick={pick} />
      {picked && <Lit street={picked} ground={ground} strong />}
      {hovered && hovered !== picked && <Lit street={hovered} ground={ground} />}
      {names && <Names index={index} ground={ground} buildings={buildings} layer={layer} labelEls={labelEls} />}
    </>
  );
}

/** Farthest that a street is pointed at (metres). */
const FAR_M = 8000;

/** What the mouse points at between the buildings: follows the ray to the ground and the decks of flyovers. */
class StreetTarget extends THREE.Object3D {
  /** The street found by the last raycast. */
  street: Street | null = null;
  /** A finger is less exact than a mouse: it may land this far beside the street, per metre of distance (about 9 px). */
  private readonly slack = window.matchMedia("(pointer: coarse)").matches ? 0.01 : 0;

  constructor(
    private readonly index: StreetIndex,
    private readonly ground: Ground,
  ) {
    super();
  }

  raycast(raycaster: THREE.Raycaster, hits: THREE.Intersection[]) {
    this.street = null;
    const o = this.worldToLocal(raycaster.ray.origin.clone());
    const d = raycaster.ray.direction;
    const at = new THREE.Vector3();
    const { index, ground } = this;
    let t = 0;
    // down through the height of the decks in small steps, then to the ground
    for (let i = 0; i < 400 && t < FAR_M; i++) {
      at.copy(d).multiplyScalar(t).add(o);
      const up = at.y - ground.height(at.x, at.z);
      const over = up - index.top - 1;
      let street: Street | null = null;
      if (up < 0.3) street = index.find(at.x, at.z, { beside: Math.min(BESIDE_M, Math.max(PAVEMENT_M, t * this.slack)) });
      else if (over <= 0 && up > 1.5) street = index.find(at.x, at.z, { up, reach: 0.7, beside: 0.5 });
      if (street || up < 0.3) {
        this.street = street;
        if (street) hits.push({ distance: t, point: at.clone().applyMatrix4(this.matrixWorld), object: this });
        return;
      }
      if (over > 0 && d.y > 0.2) return; // looks into the sky
      const slope = Math.max(0.05, -d.y + 0.2); // hills are never steeper than this
      t += over > 0 ? Math.max(1, over / slope) : Math.max(0.15, Math.min(1, up) / Math.max(0.1, -d.y));
    }
  }
}

/** Lays a band of light on a street, along all its pieces. */
function Lit({ street, ground, strong = false }: { street: Street; ground: Ground; strong?: boolean }) {
  const geometry = useMemo(() => bandGeometry(street, ground), [street, ground]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <mesh geometry={geometry} renderOrder={1} raycast={() => null}>
      {/* depth is written so that pieces that overlap are lit only once */}
      <meshBasicMaterial color={strong ? "#ff8a1f" : "#ffc233"} transparent opacity={strong ? 0.55 : 0.42} depthFunc={THREE.LessDepth} side={THREE.DoubleSide} polygonOffset polygonOffsetFactor={-6} polygonOffsetUnits={-6} />
    </mesh>
  );
}

function bandGeometry(street: Street, ground: Ground): THREE.BufferGeometry {
  const pos: number[] = [], index: number[] = [];
  for (const { w, p, y } of street.lines) {
    // points at most 5 m apart, so that the band follows the ground
    const pts: [number, number, number][] = [];
    for (let i = 0; i + 1 < p.length; i += 2) {
      const up = y ? y[i / 2] : 0.12;
      if (i > 0) {
        const [ax, az, au] = pts[pts.length - 1];
        const n = Math.ceil(Math.hypot(p[i] - ax, p[i + 1] - az) / 5);
        for (let k = 1; k < n; k++) pts.push([ax + ((p[i] - ax) * k) / n, az + ((p[i + 1] - az) * k) / n, au + ((up - au) * k) / n]);
      }
      pts.push([p[i], p[i + 1], up]);
    }
    const first = pos.length / 3;
    pts.forEach(([x, z, up], i) => {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const nx = -(b[1] - a[1]) / len, nz = (b[0] - a[0]) / len;
      for (const side of [-1, 1]) {
        const px = x + (nx * side * w) / 2, pz = z + (nz * side * w) / 2;
        pos.push(px, ground.deck(px, pz, up) + 0.25, pz);
      }
      if (i > 0) {
        const k = first + i * 2;
        index.push(k - 2, k - 1, k, k - 1, k + 1, k);
      }
    });
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  return g;
}

/** From how far each rank of street shows its name (metres). */
const SHOWN_M = [9000, 7000, 3200, 1300, 450, 900];
const FONT_PX = [13, 13, 12, 11, 11, 11];
/** How often names are chosen again while the view moves (ms). */
const CHOOSE_MS = 250;
/** Two names of one street are at least this far apart on the screen (px). */
const REPEAT_PX = 420;
/** Space round a name (px). */
const ROOM_PX = 11;
/** How many places are looked at closely each time. */
const TRIES = 300;

interface Shown {
  el: HTMLSpanElement;
  anchor: Anchor;
  /** Half the length the name takes along the street (metres). */
  half: number;
}

/** Writes the names over the picture: plain HTML text, moved and turned with the view. */
function Names({ index, ground, buildings, layer, labelEls }: { index: StreetIndex; ground: Ground; buildings: NamedFootprint[]; layer: RefObject<HTMLDivElement | null>; labelEls: RefObject<Map<string, HTMLDivElement>> }) {
  const root = useRef<THREE.Group>(null);
  const writer = useMemo(() => new NameWriter(new NameChooser(index, ground, buildings)), [index, ground, buildings]);
  useEffect(() => () => writer.clear(), [writer]);
  useFrame(({ camera, gl, size }) => {
    if (layer.current && root.current) writer.update(layer.current, camera, root.current.getWorldPosition(new THREE.Vector3()), size, gl.domElement, labelEls.current);
  });
  return <group ref={root} />;
}

/** Holds the names on the screen. Writes to the page only when the view has changed. */
class NameWriter {
  private readonly shown = new Map<Anchor, Shown>();
  private chosenAt = -Infinity;
  /** The view and the bars that the names were last chosen for, and the view they were last moved to. */
  private chosenFor = "";
  private movedTo = "";

  constructor(private readonly chooser: NameChooser) {}

  clear() {
    for (const s of this.shown.values()) s.el.remove();
    this.shown.clear();
    this.chosenAt = -Infinity;
    this.chosenFor = this.movedTo = "";
  }

  update(host: HTMLElement, camera: THREE.Camera, origin: THREE.Vector3, size: { width: number; height: number }, canvas: HTMLCanvasElement, labels: Map<string, HTMLDivElement>) {
    const now = performance.now();
    const project = projector(camera, origin, size);
    const view = [...camera.matrixWorld.elements.map((v) => v.toFixed(3)), size.width, size.height].join();
    if (now - this.chosenAt > CHOOSE_MS) {
      this.chosenAt = now;
      const blocked = blockedRects(canvas, labels);
      const state = `${view}|${blocked.map((r) => [r.left, r.right, r.top, r.bottom].map(Math.round).join()).join(";")}`;
      if (state !== this.chosenFor) {
        this.chosenFor = state;
        this.movedTo = "";
        this.show(this.chooser.choose(camera.position.clone().sub(origin), project, size, blocked, this.shown), host);
      }
    }
    if (view === this.movedTo) return;
    this.movedTo = view;
    for (const { el, anchor, half } of this.shown.values()) {
      const at = this.chooser.place(anchor, half, project);
      el.style.visibility = at ? "visible" : "hidden";
      if (at) el.style.transform = `translate3d(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px, 0) translate(-50%, -50%) rotate(${at.angle.toFixed(4)}rad)`;
    }
  }

  private show(chosen: Map<Anchor, number>, host: HTMLElement) {
    for (const [anchor, { el }] of this.shown) {
      if (chosen.has(anchor)) continue;
      this.shown.delete(anchor);
      el.style.opacity = "0";
      setTimeout(() => el.remove(), 250);
    }
    for (const [anchor, half] of chosen) {
      const s = this.shown.get(anchor);
      if (s) s.half = half;
      else this.shown.set(anchor, { el: nameElement(host, anchor.street), anchor, half });
    }
  }
}

function nameElement(host: HTMLElement, street: Street): HTMLSpanElement {
  const el = document.createElement("span");
  el.textContent = street.name;
  el.className = "absolute top-0 left-0 whitespace-nowrap font-semibold text-white transition-opacity duration-200";
  el.style.fontSize = `${FONT_PX[street.rank]}px`;
  el.style.lineHeight = "1.2";
  el.style.textShadow = "0 0 2px #000, 0 0 3px #000, 0 0 5px rgba(0,0,0,.85), 0 1px 1px #000";
  el.style.opacity = "0";
  host.append(el);
  requestAnimationFrame(() => (el.style.opacity = "1"));
  return el;
}

interface Px {
  x: number;
  y: number;
}
type Project = (x: number, y: number, z: number) => Px | null;
type Box = Pick<DOMRect, "left" | "right" | "top" | "bottom">;

/** Where a point (metres from the metro origin, height above the sea) is on the screen; null behind the camera. */
function projector(camera: THREE.Camera, origin: THREE.Vector3, size: { width: number; height: number }): Project {
  const m = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const v = new THREE.Vector4();
  return (x, y, z) => {
    v.set(x + origin.x, y + origin.y, z + origin.z, 1).applyMatrix4(m);
    return v.w <= 0.1 ? null : { x: ((v.x / v.w + 1) / 2) * size.width, y: ((1 - v.y / v.w) / 2) * size.height };
  };
}

/** Where the axis gizmo is drawn in the picture (CityStudio's GizmoHelper). */
const GIZMO: Box = { left: 30, right: 130, top: 280, bottom: 380 };

/** The bars, buttons, panel, credits, gizmo and tower labels on the screen. */
function blockedRects(canvas: HTMLCanvasElement, labels: Map<string, HTMLDivElement>): Box[] {
  const view = canvas.getBoundingClientRect();
  const labelled = [...labels.values()].filter((el) => el.style.visibility !== "hidden").flatMap((el) => [...el.children]);
  const boxes = [...document.querySelectorAll("[data-keep-clear], [data-credits]"), ...labelled].flatMap((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 ? [{ left: r.left - view.left, right: r.right - view.left, top: r.top - view.top, bottom: r.bottom - view.top }] : [];
  });
  return [GIZMO, ...boxes];
}

/** Chooses which names to write, and where along their streets. */
class NameChooser {
  private readonly anchors: Anchor[];
  /** Height above the sea of each anchor. */
  private readonly levels: Float32Array;
  private readonly plots: FootprintRaster;
  /** Height above the sea of each building's roof, and of the highest one. */
  private readonly roofs: number[];
  private readonly highest: number;
  private readonly widths = new Map<Street, number>();

  constructor(
    private readonly index: StreetIndex,
    private readonly ground: Ground,
    buildings: NamedFootprint[],
  ) {
    // no names on a street under a flyover: they would seem to be the flyover's
    this.anchors = anchorsOf(index.streets).filter((a) => a.up > 1.5 || !index.find(a.x, a.z, { up: index.top / 2 + 1.5, reach: index.top / 2, beside: 0 }));
    this.levels = Float32Array.from(this.anchors, (a) => ground.deck(a.x, a.z, a.up));
    this.plots = new FootprintRaster(buildings);
    this.roofs = buildings.map((b) => ground.height(...centroid(b.pts)) + b.h);
    this.highest = this.roofs.reduce((a, b) => Math.max(a, b), 0);
  }

  /** The middle of a name on the screen and its slant, always readable from left to right. */
  place(a: Anchor, half: number, project: Project): (Px & { angle: number }) | null {
    const p = this.at(a, -half, project), q = this.at(a, half, project), mid = this.at(a, 0, project);
    if (!p || !q || !mid) return null;
    let angle = Math.atan2(q.y - p.y, q.x - p.x);
    if (angle > Math.PI / 2) angle -= Math.PI;
    else if (angle <= -Math.PI / 2) angle += Math.PI;
    return { ...mid, angle };
  }

  private at(a: Anchor, along: number, project: Project): Px | null {
    const x = a.x + a.dx * along, z = a.z + a.dz * along;
    return project(x, this.ground.deck(x, z, a.up), z);
  }

  /** The names to show, each with half its length along the street. Names shown already are kept where they fit. */
  choose(eye: THREE.Vector3, project: Project, size: { width: number; height: number }, blocked: Box[], now: ReadonlyMap<Anchor, unknown>): Map<Anchor, number> {
    const most = size.width < 640 ? 16 : 40;
    const list: { a: Anchor; score: number }[] = [];
    for (let i = 0; i < this.anchors.length; i++) {
      const a = this.anchors[i], y = this.levels[i];
      const d = Math.hypot(a.x - eye.x, eye.y - y, a.z - eye.z);
      const far = d / SHOWN_M[a.street.rank];
      if (far > 1) continue;
      const p = project(a.x, y, a.z);
      if (!p || p.x < 20 || p.y < 20 || p.x > size.width - 20 || p.y > size.height - 20) continue;
      list.push({ a, score: far + a.street.rank * 0.12 - (now.has(a) ? 0.3 : 0) });
    }
    list.sort((p, q) => p.score - q.score);
    const out = new Map<Anchor, number>();
    const taken: Px[] = [];
    const placed: { street: Street; at: Px }[] = [];
    let tries = 0;
    for (const { a } of list) {
      if (out.size >= most || tries >= TRIES) break;
      const mid = this.at(a, 0, project);
      if (!mid || placed.some((o) => o.street.name === a.street.name && Math.hypot(o.at.x - mid.x, o.at.y - mid.y) < REPEAT_PX)) continue;
      const wide = this.widthOf(a.street) / 2;
      const p = this.at(a, -4, project), q = this.at(a, 4, project);
      if (!p || !q) continue;
      const half = wide / (Math.hypot(q.x - p.x, q.y - p.y) / 8);
      if (!(half < 160)) continue; // seen end-on, or too far to fit
      const from = this.at(a, -half, project), to = this.at(a, half, project);
      if (!from || !to || !this.follows(a, half)) continue;
      const spots: Px[] = [];
      const n = Math.ceil((wide * 2) / 14);
      const len = Math.hypot(to.x - from.x, to.y - from.y) || 1;
      for (let i = 0; i <= n; i++) {
        const t = (i / n - 0.5) * wide * 2;
        spots.push({ x: mid.x + ((to.x - from.x) / len) * t, y: mid.y + ((to.y - from.y) / len) * t });
      }
      if (spots.some((s) => s.x < 8 || s.y < 8 || s.x > size.width - 8 || s.y > size.height - 8)) continue;
      if (spots.some((s) => blocked.some((r) => s.x > r.left - ROOM_PX && s.x < r.right + ROOM_PX && s.y > r.top - ROOM_PX && s.y < r.bottom + ROOM_PX))) continue;
      if (spots.some((s) => taken.some((o) => Math.abs(o.x - s.x) < ROOM_PX * 2 && Math.abs(o.y - s.y) < ROOM_PX * 2))) continue;
      tries++;
      if (![0, -0.8, 0.8].every((k) => this.isSeen(a, half * k, eye))) continue;
      out.set(a, half);
      taken.push(...spots);
      placed.push({ street: a.street, at: mid });
    }
    return out;
  }

  private widthOf(s: Street): number {
    let w = this.widths.get(s);
    if (w === undefined) {
      const g = document.createElement("canvas").getContext("2d");
      if (g) g.font = `600 ${FONT_PX[s.rank]}px ${getComputedStyle(document.body).fontFamily}`;
      w = g?.measureText(s.name).width ?? s.name.length * 7;
      this.widths.set(s, w);
    }
    return w;
  }

  /** Whether the street keeps straight for this long on both sides. */
  private follows(a: Anchor, half: number): boolean {
    for (let t = 8; t < half + 8; t += 8) {
      const d = Math.min(t, half);
      for (const s of [-d, d]) if (!this.index.find(a.x + a.dx * s, a.z + a.dz * s, { up: a.up, reach: 4, beside: 2, only: a.street })) return false;
    }
    return true;
  }

  /** Whether no building stands between the camera and this place on the street. */
  private isSeen(a: Anchor, along: number, eye: THREE.Vector3): boolean {
    const x = a.x + a.dx * along, z = a.z + a.dz * along;
    const y = this.ground.deck(x, z, a.up) + 0.5;
    const dx = eye.x - x, dy = eye.y - y, dz = eye.z - z;
    const flat = Math.hypot(dx, dz) || 1;
    for (let d = 2; d < flat; d += 3) {
      const t = d / flat, h = y + dy * t;
      if (h > this.highest) return true;
      const b = this.plots.at(x + dx * t, z + dz * t);
      if (b >= 0 && this.roofs[b] > h) return false;
    }
    return true;
  }
}
