import * as THREE from "three";
import type { CityArea, CityBuilding, CityRoad, Pt } from "@/lib/city";

/**
 * Turns footprints into three.js geometry. A shape's (x, y) is (worldX, -worldZ); the extrusion
 * runs along +Z and is rotated so it points up (+Y).
 */
export function footprintShape(pts: Pt[]): THREE.Shape {
  return new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)));
}

export function extrudeFootprint(pts: Pt[], height: number): THREE.BufferGeometry {
  const geo = new THREE.ExtrudeGeometry(footprintShape(pts), { depth: height, bevelEnabled: false });
  geo.rotateX(-Math.PI / 2);
  return geo;
}

interface Buffers {
  pos: number[];
  nrm: number[];
  uv: number[];
}

function append(target: Buffers, geo: THREE.BufferGeometry, start: number, count: number) {
  const p = geo.getAttribute("position");
  const n = geo.getAttribute("normal");
  const u = geo.getAttribute("uv");
  for (let i = start; i < start + count; i++) {
    target.pos.push(p.getX(i), p.getY(i), p.getZ(i));
    target.nrm.push(n.getX(i), n.getY(i), n.getZ(i));
    target.uv.push(u.getX(i), u.getY(i));
  }
}

function toGeometry(b: Buffers): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(b.pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(b.nrm, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(b.uv, 2));
  g.computeBoundingSphere();
  return g;
}

/** All context buildings merged into two meshes' worth of geometry: roofs and walls. */
export function buildCity(buildings: CityBuilding[]): { roofs: THREE.BufferGeometry; walls: THREE.BufferGeometry } {
  const roofs: Buffers = { pos: [], nrm: [], uv: [] };
  const walls: Buffers = { pos: [], nrm: [], uv: [] };
  for (const b of buildings) {
    if (b.pts.length < 3) continue;
    let geo: THREE.BufferGeometry;
    try {
      geo = extrudeFootprint(b.pts, b.h);
    } catch {
      continue; // self-intersecting footprints occasionally fail to triangulate
    }
    geo.computeVertexNormals();
    // ExtrudeGeometry is non-indexed with group 0 = caps (roof + floor) and group 1 = sides.
    const [caps, sides] = geo.groups;
    if (caps) append(roofs, geo, caps.start, caps.count);
    if (sides) append(walls, geo, sides.start, sides.count);
    geo.dispose();
  }
  return { roofs: toGeometry(roofs), walls: toGeometry(walls) };
}

/** Roads as flat ribbons slightly above the ground. */
export function buildRoads(roads: CityRoad[], y: number): THREE.BufferGeometry {
  const pos: number[] = [];
  for (const r of roads) {
    const half = r.w / 2;
    for (let i = 0; i < r.pts.length - 1; i++) {
      const [x1, z1] = r.pts[i];
      const [x2, z2] = r.pts[i + 1];
      const dx = x2 - x1;
      const dz = z2 - z1;
      const len = Math.hypot(dx, dz);
      if (len < 0.01) continue;
      // Extend each segment by half a width so joints have no gaps.
      const ux = dx / len;
      const uz = dz / len;
      const ax = x1 - ux * half;
      const az = z1 - uz * half;
      const bx = x2 + ux * half;
      const bz = z2 + uz * half;
      const nx = -uz * half;
      const nz = ux * half;
      // Counter-clockwise seen from above, so the ribbon faces up (+Y) and is not culled.
      pos.push(ax + nx, y, az + nz, bx + nx, y, bz + nz, ax - nx, y, az - nz);
      pos.push(bx + nx, y, bz + nz, bx - nx, y, bz - nz, ax - nx, y, az - nz);
    }
  }
  return flat(pos);
}

function flat(pos: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  const up = new Float32Array(pos.length);
  for (let i = 1; i < up.length; i += 3) up[i] = 1;
  g.setAttribute("normal", new THREE.BufferAttribute(up, 3));
  g.computeBoundingSphere();
  return g;
}

/** Parks or water as flat polygons at height y. */
export function buildAreas(areas: CityArea[], y: number): THREE.BufferGeometry {
  const pos: number[] = [];
  for (const a of areas) {
    if (a.pts.length < 3) continue;
    const contour = a.pts.map(([x, z]) => new THREE.Vector2(x, z));
    if (THREE.ShapeUtils.isClockWise(contour)) contour.reverse();
    let tris: number[][];
    try {
      tris = THREE.ShapeUtils.triangulateShape(contour, []);
    } catch {
      continue;
    }
    for (const [i, j, k] of tris) {
      // (x, z) counter-clockwise in the xz plane is clockwise from above: emit i, k, j.
      for (const idx of [i, k, j]) pos.push(contour[idx].x, y, contour[idx].y);
    }
  }
  return flat(pos);
}

/** Facade texture: a grid of windows. `lit` makes the emissive version used at night. */
export function windowTexture(lit: boolean): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext("2d");
  if (ctx) {
    ctx.fillStyle = lit ? "#000000" : "#d6d1c8";
    ctx.fillRect(0, 0, 128, 128);
    for (let col = 0; col < 2; col++) {
      for (let row = 0; row < 2; row++) {
        const x = 10 + col * 64;
        const y = 12 + row * 64;
        if (lit) {
          ctx.fillStyle = Math.random() > 0.45 ? "#ffd89a" : "#1a1a1a";
        } else {
          const g = ctx.createLinearGradient(x, y, x, y + 40);
          g.addColorStop(0, "#9fb0c0");
          g.addColorStop(1, "#7f92a6");
          ctx.fillStyle = g;
        }
        ctx.fillRect(x, y, 44, 40);
      }
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  // UVs on walls are in meters: one tile = 2 windows across 8 m, 2 floors over 6.4 m.
  t.repeat.set(1 / 8, 1 / 6.4);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
