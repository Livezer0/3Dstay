"use client";

import { useEffect, useMemo, useState } from "react";
import * as THREE from "three";
import { toLocal } from "@/lib/city";
import { atmosphere, LAMP_LIGHT_GLSL } from "./atmosphere";
import type { Ground } from "./ground";
import { roofColour } from "./roofColours";
import { zoneShape, type Zone } from "./Surroundings";
import type { Poly, SurroundingsData } from "./surroundingsGeometry";
import Trees from "./Trees";

const RING_M = 900; // how far the houses reach out from the district (neighbours.py cuts them at the same)
const MAX_TREES = 7000;
const PX = 4; // metres per pixel of the lookup canvases
const PICTURE = "/geo/metro-manila.webp";
const PICTURE_HALF = 18000;

/**
 * The neighbourhood just outside the open district, so the detailed model does not end in a bare edge: the
 * real houses of the map as plain boxes and pitched roofs (public/geo/around, scripts/osm/neighbours.py), at
 * their own place, size and direction. Their looks are made up, in the roof colours measured in drone photos.
 * Where the map has no houses but the satellite picture shows a built-up place, made-up blocks fill in. Trees
 * stand where the picture is green.
 */
export default function Outskirts({ data, ground, center, main, others, slug }: { data: SurroundingsData; ground: Ground; center: { lat: number; lng: number }; main: Zone; others: Zone[]; slug: string }) {
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [mapped, setMapped] = useState<{ slug: string; rows: ArrayBuffer | null } | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch(`/geo/around/${slug}.bin`)
      .then((res) => (res.ok ? res.arrayBuffer() : null))
      .catch(() => null)
      .then((rows) => !cancelled && setMapped({ slug, rows }));
    return () => {
      cancelled = true;
    };
  }, [slug]);
  useEffect(() => {
    let cancelled = false;
    const im = new Image();
    im.onload = () => !cancelled && setImage(im);
    im.src = PICTURE;
    return () => {
      cancelled = true;
    };
  }, []);
  const offset = useMemo(() => toLocal(center, data.origin.lat, data.origin.lng), [center, data]);
  const filler = useMemo(() => (image && mapped?.slug === slug ? plan(data, image, main, others, mapped.rows) : null), [data, image, main, others, mapped, slug]);

  const meshes = useMemo(() => {
    if (!filler) return null;
    const flat = new THREE.BoxGeometry(1, 1, 1);
    flat.translate(0, 0.5, 0);
    const idx = Array.from(flat.index?.array ?? []);
    idx.splice(18, 6); // no floor
    flat.setIndex(idx);
    flat.clearGroups();
    const material = houseMaterial();
    const n = filler.houses.length / 6;
    const pitched = (i: number) => filler.houses[i * 6 + 5] < 7.5 && filler.houses[i * 6 + 3] < 22 && (i * 0.618) % 1 < 0.72;
    const mat = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), c = new THREE.Color();
    return [flat, gableHouse()].map((geo, kind) => {
      const mine = Array.from({ length: n }, (_, i) => i).filter((i) => pitched(i) === (kind === 1));
      const m = new THREE.InstancedMesh(geo, material, Math.max(1, mine.length));
      mine.forEach((i, k) => {
        const [x, z, l, w, a, h] = filler.houses.slice(i * 6, i * 6 + 6);
        m.setMatrixAt(k, mat.compose(p.set(x, ground.height(x, z) - 1.6, z), q.setFromAxisAngle(up, a), s.set(l, h + 1.6, w)));
        m.setColorAt(k, c.fromArray(filler.colors, i * 3));
      });
      m.count = mine.length;
      m.receiveShadow = true;
      m.raycast = () => {};
      m.computeBoundingSphere();
      return m;
    });
  }, [filler, ground]);
  useEffect(
    () => () =>
      meshes?.forEach((m) => {
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
        m.dispose();
      }),
    [meshes],
  );

  if (!meshes || !filler) return null;
  return (
    <group position={[offset[0], 0, offset[1]]}>
      {meshes.map((m) => (
        <primitive key={m.uuid} object={m} />
      ))}
      <Trees trees={filler.trees} ground={ground} detailed={false} />
    </group>
  );
}

/** A house 1 m wide, deep and high: walls up to 0.7 and a pitched roof along its length, reaching a little past the walls. */
function gableHouse(): THREE.BufferGeometry {
  const E = 0.7, o = 0.54;
  const pos: number[] = [];
  const quad = (a: number[], b: number[], c: number[], d: number[]) => pos.push(...a, ...b, ...c, ...a, ...c, ...d);
  const wall = (x1: number, z1: number, x2: number, z2: number) => quad([x1, 0, z1], [x2, 0, z2], [x2, E, z2], [x1, E, z1]);
  wall(-0.5, 0.5, 0.5, 0.5);
  wall(0.5, 0.5, 0.5, -0.5);
  wall(0.5, -0.5, -0.5, -0.5);
  wall(-0.5, -0.5, -0.5, 0.5);
  pos.push(0.5, E, 0.5, 0.5, E, -0.5, 0.5, 1, 0, -0.5, E, -0.5, -0.5, E, 0.5, -0.5, 1, 0);
  const low = 1 - (1 - E) * (o / 0.5);
  quad([-o, low, o], [o, low, o], [o, 1, 0], [-o, 1, 0]);
  quad([o, low, -o], [-o, low, -o], [-o, 1, 0], [o, 1, 0]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}

function houseMaterial() {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.9 });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uNight: atmosphere.uNight, uNoise: atmosphere.uNoise });
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying float vRoof;\nvarying float vUp;\nvarying float vAlong;\nvarying float vHouse;\nvarying vec3 vAt;")
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        vRoof = step( 0.2, normal.y );
        vUp = position.y;
        vAlong = abs( normal.z ) > 0.5 ? position.x * length( instanceMatrix[ 0 ].xyz ) : position.z * length( instanceMatrix[ 2 ].xyz );
        vHouse = fract( instanceMatrix[ 3 ].x * 0.137 + instanceMatrix[ 3 ].z * 0.291 );
        vAt = vec3( instanceMatrix[ 3 ].x + position.x * 6.0, position.y * length( instanceMatrix[ 1 ].xyz ) - 1.6, instanceMatrix[ 3 ].z + position.z * 9.0 );`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vRoof;\nvarying float vUp;\nvarying float vAlong;\nvarying float vHouse;\nvarying vec3 vAt;\nuniform float uNight;\nuniform sampler2D uNoise;\n" + LAMP_LIGHT_GLSL)
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        // plastered walls from grey to cream with a row of windows on each floor; roofs keep their own colour, streaked by rain
        vec3 wall = mix( vec3( 0.26, 0.26, 0.25 ), vec3( 0.6, 0.58, 0.53 ), vHouse ) * mix( 0.62, 1.0, smoothstep( 0.0, 4.0, vAt.y ) );
        vec2 cell = vec2( fract( vAlong / 2.7 + 0.5 ), fract( vAt.y / 3.0 ) );
        float pane = step( 0.27, cell.x ) * step( cell.x, 0.73 ) * step( 0.32, cell.y ) * step( cell.y, 0.76 ) * step( 0.0, vAt.y );
        float far = smoothstep( 260.0, 700.0, length( vViewPosition ) );
        wall *= mix( 1.0 - 0.72 * pane, 0.84, far );
        vec3 sheet = diffuseColor.rgb * mix( 0.72, 1.16, texture2D( uNoise, vAt.xz / 11.0 ).g );
        diffuseColor.rgb = mix( wall, sheet, vRoof );`,
      )
      // street lamps on the walls after dark, a little of it on the roofs
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        float lamps = smoothstep( 0.2, 0.75, texture2D( uNoise, vAt.xz / 170.0 ).r ) * mix( exp( - max( vAt.y, 0.0 ) / 4.5 ), 0.16, vRoof );
        totalEmissiveRadiance += diffuseColor.rgb * lampLight( vAt.xz, uNoise ) * lamps * 1.5 * uNight;`,
      );
  };
  m.customProgramCacheKey = () => "outskirts";
  return m;
}

/**
 * Lays out the houses [x, z, length, width, angle, height] in metres, and trees as in scene.json.
 * `rows`: the mapped houses, 8 bytes each (see scripts/osm/neighbours.py), null when they could not be loaded.
 */
function plan(data: SurroundingsData, image: HTMLImageElement, main: Zone, others: Zone[], rows: ArrayBuffer | null): { houses: number[]; colors: number[]; trees: number[] } {
  const zone = zoneShape(main, data.origin);
  const rest = others.map((o) => zoneShape(o, data.origin));
  const [cx, cn, w, h] = zone.kind === 0
    ? [(zone.v[0] + zone.v[1]) / 2, (zone.v[2] + zone.v[3]) / 2, zone.v[1] - zone.v[0], zone.v[3] - zone.v[2]]
    : [zone.v[0], zone.v[1], zone.v[2] * 2, zone.v[2] * 2];
  const W = Math.ceil((w + RING_M * 2) / PX), H = Math.ceil((h + RING_M * 2) / PX);
  const x0 = cx - (W * PX) / 2, n1 = cn + (H * PX) / 2; // west and north edge
  const pixels = (draw: (ctx: CanvasRenderingContext2D) => void): Uint8ClampedArray | null => {
    const c = document.createElement("canvas");
    c.width = W;
    c.height = H;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    draw(ctx);
    return ctx.getImageData(0, 0, W, H).data;
  };
  const k = image.width / (PICTURE_HALF * 2);
  const photo = pixels((ctx) => ctx.drawImage(image, (x0 + PICTURE_HALF) * k, (PICTURE_HALF - n1) * k, W * PX * k, H * PX * k, 0, 0, W, H));
  const wet = pixels((ctx) => {
    ctx.fillStyle = ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 5; // a bank of about 10 m
    const path = (r: number[]) => {
      for (let i = 0; i + 1 < r.length; i += 2) ctx[i ? "lineTo" : "moveTo"]((r[i] - x0) / PX, (n1 - r[i + 1]) / PX);
    };
    const fill = (poly: Poly) => {
      ctx.beginPath();
      for (const r of poly) {
        path(r);
        ctx.closePath();
      }
      ctx.fill("evenodd");
      ctx.stroke();
    };
    for (const list of [data.sea, data.lakes, data.rivers]) for (const poly of list) fill(poly);
    for (const l of data.riverLines) {
      ctx.lineWidth = l.w / PX + 3;
      ctx.beginPath();
      path(l.p);
      ctx.stroke();
    }
  });
  // the towers that are drawn from the far skyline stand here already
  const tall = pixels((ctx) => {
    ctx.fillStyle = "#ffffff";
    for (const { p } of data.towers) {
      ctx.beginPath();
      for (let i = 0; i + 1 < p.length; i += 2) ctx[i ? "lineTo" : "moveTo"]((p[i] - x0) / PX, (n1 - p[i + 1]) / PX);
      ctx.fill();
    }
  });
  const houses: number[] = [], colors: number[] = [], trees: number[] = [];
  if (!photo || !wet || !tall) return { houses, colors, trees };

  let s = 19;
  const r = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const c = new THREE.Color();
  const add = (x: number, n: number, l: number, w: number, a: number, height: number, i: number) => {
    houses.push(x, -n, l, w, a, height);
    const roof = roofColour(r()).toArray();
    c.setRGB(photo[i] / 255, photo[i + 1] / 255, photo[i + 2] / 255, THREE.SRGBColorSpace);
    const lift = 0.6 + r() * 0.45;
    colors.push((roof[0] * 0.85 + c.r * 0.15) * lift, (roof[1] * 0.85 + c.g * 0.15) * lift, (roof[2] * 0.85 + c.b * 0.15) * lift);
  };
  const tree = (x: number, n: number) => {
    const kind = r() < 0.3 ? 0 : r() < 0.6 ? 1 : 3;
    const size = kind === 0 ? 55 + r() * 25 : kind === 1 ? 32 + r() * 10 : 24 + r() * 8;
    trees.push(Math.round(x * 10), Math.round(-n * 10), kind, Math.round(size), Math.round(size * (kind === 0 ? 1.35 : 2)));
  };
  // the picture has a green cast (3 to 6 levels over plain houses): only what stands out from it is planted
  const greenness = (i: number) => photo[i + 1] - Math.max(photo[i], photo[i + 2]);
  const isGreen = (i: number) => {
    const over = greenness(i);
    return over > 11 || (over > 5 && photo[i] + photo[i + 1] + photo[i + 2] < 264);
  };

  // ---- the houses the map has ----
  const CELL = 48, GW = Math.ceil((W * PX) / CELL), GH = Math.ceil((H * PX) / CELL);
  const known = new Uint8Array(GW * GH); // cells with mapped houses in or next to them: nothing made up there
  const under = new Uint8Array(W * H); // pixels under a mapped house
  const view = rows && new DataView(rows);
  for (let o = 0; view && o + 8 <= view.byteLength; o += 8) {
    const x = cx + view.getInt16(o, true) * 0.2, n = cn + view.getInt16(o + 2, true) * 0.2;
    const px = Math.floor((x - x0) / PX), py = Math.floor((n1 - n) / PX);
    if (px < 0 || py < 0 || px >= W || py >= H) continue;
    const gx = Math.floor((px * PX) / CELL), gy = Math.floor((py * PX) / CELL);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (gx + a >= 0 && gx + a < GW && gy + b >= 0 && gy + b < GH) known[(gy + b) * GW + gx + a] = 1;
    const thin = (zone.dist(x, n) - 620) / 280; // towards the end of the ring they give way to the picture
    if (tall[(py * W + px) * 4 + 3] > 40 || (thin > 0 && r() < thin * thin)) continue;
    const l = view.getUint8(o + 4) / 2, w = view.getUint8(o + 5) / 2, a = (view.getUint8(o + 6) / 256) * Math.PI;
    for (let e = -l / 2; e <= l / 2; e += PX) {
      const qx = Math.floor((x + Math.cos(a) * e - x0) / PX), qy = Math.floor((n1 - n - Math.sin(a) * e) / PX);
      if (qx >= 0 && qy >= 0 && qx < W && qy < H) under[qy * W + qx] = 1;
    }
    add(x, n, l, w, a, view.getUint8(o + 7) / 2, (py * W + px) * 4);
  }
  // trees in their yards and streets, most where the picture is green; the nearest ones when there are too many
  const spots: [number, number, number][] = [];
  for (let py = 1; view && py < H; py += 2) {
    for (let px = 1; px < W; px += 2) {
      const i = py * W + px;
      if (under[i] || wet[i * 4 + 3] > 40 || tall[i * 4 + 3] > 40 || !known[Math.floor((py * PX) / CELL) * GW + Math.floor((px * PX) / CELL)]) continue;
      if (r() > (isGreen(i * 4) ? 0.5 : greenness(i * 4) > 6 ? 0.26 : 0.09)) continue;
      const x = x0 + (px + r()) * PX, n = n1 - (py + r()) * PX;
      const d = zone.dist(x, n);
      if (d < 4 || d > RING_M || rest.some((q) => q.dist(x, n) < 4)) continue;
      spots.push([x, n, d]);
    }
  }
  const keep = MAX_TREES / Math.max(1, spots.length);
  for (const [x, n, d] of spots) if (keep >= 1 || r() < keep * 2 * (1 - d / RING_M)) tree(x, n);

  // ---- made-up ones where it has none ----
  const turn = 0.21; // the grid's angle
  const co = Math.cos(turn), si = Math.sin(turn);
  const reach = Math.hypot(W, H) * PX * 0.5;
  // blocks of two rows of houses back to back between streets
  for (let v = -reach; v < reach; v += 38) {
    let u = -reach - r() * 40;
    while (u < reach) {
      const block = 60 + r() * 70;
      for (let row = 0; row < 2; row++) {
        for (let a = 4; a < block - 8; ) {
          const lot = 6 + r() * r() * 13;
          const depth = 10 + r() * 6;
          const U = u + a + lot / 2, V = v + 4 + row * (32 - depth) + depth / 2; // backs near each other, fronts on the street
          a += lot + (r() < 0.12 ? 5 : r() * 1.2);
          const bend = Math.sin(U / 330) * 26 + Math.sin(V / 270 + 2) * 18; // streets that are not dead straight
          const x = cx + U * co - (V + bend) * si, n = cn + U * si + (V + bend) * co;
          const d = zone.dist(x, n);
          if (d < 9 || d > RING_M || r() < Math.pow(d / RING_M, 3) * 0.8) continue;
          if (rest.some((q) => q.dist(x, n) < 8)) continue;
          const px = Math.floor((x - x0) / PX), py = Math.floor((n1 - n) / PX);
          if (px < 0 || py < 0 || px >= W || py >= H) continue;
          const i = (py * W + px) * 4;
          if (wet[i + 3] > 40 || tall[i + 3] > 40 || known[Math.floor((py * PX) / CELL) * GW + Math.floor((px * PX) / CELL)]) continue;
          const lum = (photo[i] + photo[i + 1] + photo[i + 2]) / 3;
          if (lum < 62 && photo[i + 2] >= photo[i] - 4) continue; // open water the map does not have (new reclamation)
          const green = isGreen(i);
          if (green || r() < (greenness(i) > 6 ? 0.3 : 0.15)) {
            if (r() < (green ? 0.32 : 0.8)) tree(x, n);
            if (green) continue;
          }
          if (lum > 205 && r() < 0.8) continue; // big bright roofs, aprons and bare lots: leave them to the picture
          const height = r() < 0.07 ? 9 + r() * 8 : 3.4 + r() * 4.6;
          const slope = Math.cos(U / 330) * (26 / 330);
          add(x, n, lot, depth, turn + slope + (r() - 0.5) * 0.09, height, i);
        }
      }
      u += block + 7 + r() * 4;
    }
  }
  return { houses, colors, trees };
}
