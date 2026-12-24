"use client";

import { useEffect, useMemo, useState } from "react";
import * as THREE from "three";
import { toLocal } from "@/lib/city";
import { atmosphere, LAMP_LIGHT_GLSL } from "./atmosphere";
import type { Ground } from "./ground";
import { zoneShape, type Zone } from "./Surroundings";
import type { Poly, SurroundingsData } from "./surroundingsGeometry";
import Trees from "./Trees";

const RING_M = 850; // how far the filler blocks reach out from the district
const PX = 4; // metres per pixel of the lookup canvases
const PICTURE = "/geo/metro-manila.webp";
const PICTURE_HALF = 18000;

/**
 * The neighbourhood just outside the open district: plain houses and trees in street blocks, coloured by
 * the satellite picture and kept off water, open ground and the other districts, so the detailed model
 * does not end in a bare edge. They stand in for the real houses there and carry no names.
 */
export default function Outskirts({ data, ground, center, main, others }: { data: SurroundingsData; ground: Ground; center: { lat: number; lng: number }; main: Zone; others: Zone[] }) {
  const [image, setImage] = useState<HTMLImageElement | null>(null);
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
  const filler = useMemo(() => (image ? plan(data, image, main, others) : null), [data, image, main, others]);

  const mesh = useMemo(() => {
    if (!filler) return null;
    const geo = new THREE.BoxGeometry(1, 1, 1);
    geo.translate(0, 0.5, 0);
    const idx = Array.from(geo.index?.array ?? []);
    idx.splice(18, 6); // no floor
    geo.setIndex(idx);
    geo.clearGroups();
    const n = filler.houses.length / 6;
    const m = new THREE.InstancedMesh(geo, houseMaterial(), Math.max(1, n));
    const mat = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), c = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const [x, z, l, w, a, h] = filler.houses.slice(i * 6, i * 6 + 6);
      m.setMatrixAt(i, mat.compose(p.set(x, ground.height(x, z) - 1.6, z), q.setFromAxisAngle(up, a), s.set(l, h + 1.6, w)));
      m.setColorAt(i, c.fromArray(filler.colors, i * 3));
    }
    m.count = n;
    m.receiveShadow = true;
    m.raycast = () => {};
    m.computeBoundingSphere();
    return m;
  }, [filler, ground]);
  useEffect(
    () => () => {
      if (!mesh) return;
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
      mesh.dispose();
    },
    [mesh],
  );
  const plainMat = useMemo(() => mesh?.material, [mesh]);

  if (!mesh || !filler || !plainMat) return null;
  return (
    <group position={[offset[0], 0, offset[1]]}>
      <primitive object={mesh} material={plainMat} />
      <Trees trees={filler.trees} ground={ground} detailed={false} />
    </group>
  );
}

function houseMaterial() {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.9 });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uNight: atmosphere.uNight, uNoise: atmosphere.uNoise });
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying float vRoof;\nvarying float vUp;\nvarying vec3 vAt;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvRoof = step( 0.5, normal.y );\nvUp = position.y;\nvAt = vec3( instanceMatrix[ 3 ].x + position.x * 6.0, position.y * length( instanceMatrix[ 1 ].xyz ) - 1.6, instanceMatrix[ 3 ].z + position.z * 9.0 );");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vRoof;\nvarying float vUp;\nvarying vec3 vAt;\nuniform float uNight;\nuniform sampler2D uNoise;\n" + LAMP_LIGHT_GLSL)
      .replace("#include <color_fragment>", "#include <color_fragment>\nfloat pale = dot( diffuseColor.rgb, vec3( 0.33 ) );\ndiffuseColor.rgb = mix( mix( vec3( pale ), diffuseColor.rgb, 0.4 ) * vec3( 1.2, 1.14, 1.02 ) * mix( 0.6, 1.0, vUp ), diffuseColor.rgb, vRoof );")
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

/** Lays out the filler: houses [x, z, length, width, angle, height] in metres and trees as in scene.json. */
function plan(data: SurroundingsData, image: HTMLImageElement, main: Zone, others: Zone[]): { houses: number[]; colors: number[]; trees: number[] } {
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
    // the towers that are drawn from the far skyline stand here already
    ctx.lineWidth = 2;
    for (const t of data.towers) fill([t.p]);
  });
  const houses: number[] = [], colors: number[] = [], trees: number[] = [];
  if (!photo || !wet) return { houses, colors, trees };

  let s = 19;
  const r = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const roofs = [[0.4, 0.4, 0.39], [0.46, 0.45, 0.43], [0.32, 0.34, 0.35], [0.38, 0.17, 0.12], [0.3, 0.13, 0.1], [0.2, 0.28, 0.36], [0.24, 0.33, 0.27], [0.5, 0.49, 0.47]];
  const c = new THREE.Color();
  const turn = 0.21; // the grid's angle
  const co = Math.cos(turn), si = Math.sin(turn);
  const reach = Math.hypot(W, H) * PX * 0.5;
  // blocks of two rows of houses back to back between streets
  for (let v = -reach; v < reach; v += 41) {
    let u = -reach - r() * 40;
    while (u < reach) {
      const block = 60 + r() * 70;
      for (let row = 0; row < 2; row++) {
        for (let a = 4; a < block - 8; ) {
          const lot = 6.5 + r() * 7;
          const depth = 11 + r() * 5;
          const U = u + a + lot / 2, V = v + 5 + row * 17 + depth / 2;
          a += lot + (r() < 0.12 ? 5 : 0.6);
          const bend = Math.sin(U / 330) * 26 + Math.sin(V / 270 + 2) * 18; // streets that are not dead straight
          const x = cx + U * co - (V + bend) * si, n = cn + U * si + (V + bend) * co;
          const d = zone.dist(x, n);
          if (d < 9 || d > RING_M || r() < Math.pow(d / RING_M, 3) * 0.8) continue;
          if (rest.some((q) => q.dist(x, n) < 8)) continue;
          const px = Math.floor((x - x0) / PX), py = Math.floor((n1 - n) / PX);
          if (px < 0 || py < 0 || px >= W || py >= H) continue;
          const i = (py * W + px) * 4;
          if (wet[i + 3] > 40) continue;
          const [R, G, B] = [photo[i], photo[i + 1], photo[i + 2]];
          const lum = (R + G + B) / 3;
          if (lum < 62 && B >= R - 4) continue; // open water the map does not have (new reclamation)
          const green = G - Math.max(R, B) > 3 || (G > R && lum < 82);
          if (green || r() < 0.07) {
            if (r() < 0.32) {
              const kind = r() < 0.3 ? 0 : r() < 0.6 ? 1 : 3;
              const size = kind === 0 ? 55 + r() * 25 : kind === 1 ? 32 + r() * 10 : 24 + r() * 8;
              trees.push(Math.round(x * 10), Math.round(-n * 10), kind, Math.round(size), Math.round(size * (kind === 0 ? 1.35 : 2)));
            }
            if (green) continue;
          }
          if (lum > 205 && r() < 0.8) continue; // big bright roofs, aprons and bare lots: leave them to the picture
          const height = r() < 0.06 ? 9 + r() * 6 : 3.4 + r() * 3.8;
          const slope = Math.cos(U / 330) * (26 / 330);
          houses.push(x, -n, lot, depth, turn + slope, height);
          const roof = roofs[Math.floor(Math.pow(r(), 1.25) * roofs.length)];
          c.setRGB(R / 255, G / 255, B / 255, THREE.SRGBColorSpace);
          const lift = 0.8 + r() * 0.45;
          colors.push((roof[0] * 0.55 + c.r * 0.6) * lift, (roof[1] * 0.55 + c.g * 0.6) * lift, (roof[2] * 0.55 + c.b * 0.6) * lift);
        }
      }
      u += block + 7 + r() * 4;
    }
  }
  return { houses, colors, trees };
}
