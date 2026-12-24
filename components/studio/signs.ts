import * as THREE from "three";
import { atmosphere } from "./atmosphere";

/**
 * Shop signs, painted into one picture: what a shop sells, in the words and colours of Manila's streets, never a
 * real shop's name or brand. Wide boards hang over the ground floor, tall ones stick out over the sidewalk.
 */
const WIDE: readonly (readonly [string, string, string, string])[] = [
  ["BAKERY", "Fresh pandesal daily", "#b3261e", "#fff4d6"], ["LAUNDRY", "Wash · Dry · Fold", "#0f5fa8", "#ffffff"], ["PHARMACY", "Open 24 hours", "#117a3d", "#ffffff"], ["SARI-SARI STORE", "Load · Ice · Softdrinks", "#e0a81c", "#5b1410"],
  ["COFFEE", "Roasted here", "#2c1d14", "#ecd9b4"], ["SALON & SPA", "Haircut · Color · Nails", "#8a2560", "#ffe9f4"], ["HARDWARE", "Paint · Plumbing · Electrical", "#d9541e", "#ffffff"], ["CARINDERIA", "Lutong bahay", "#f2d13b", "#a01c14"],
  ["DENTAL CLINIC", "Walk-ins welcome", "#e9f3f5", "#126a86"], ["MONEY CHANGER", "Best rates today", "#17452c", "#f4dc6a"], ["BARBERSHOP", "Est. on this corner", "#101214", "#f0f0ec"], ["WATER REFILLING", "Purified · Alkaline", "#1c86c4", "#ffffff"],
  ["MILK TEA", "Freshly brewed", "#f6ead8", "#6b3d1e"], ["OPTICAL", "Eye check-up", "#1a2f6b", "#ffffff"], ["GRILL & RESTO", "Unli rice", "#7d120f", "#ffd75e"], ["PRINT · COPY · ID", "While you wait", "#f3f3ef", "#1b1b1b"],
  ["CELLPHONE REPAIR", "Screen · Battery", "#232a86", "#ffee55"], ["PET SHOP", "Food · Grooming", "#3a8f86", "#ffffff"], ["VULCANIZING", "Tires · Air", "#c9c4b4", "#a01c14"], ["CONVENIENCE STORE", "Open 24 hours", "#ffffff", "#0c7a4a"],
  ["TRAVEL & TOURS", "Tickets · Passport", "#0b7f9b", "#fff6cf"], ["PAWNSHOP", "Sangla · Padala", "#a3151b", "#ffe14d"], ["FLOWERS", "Wreaths · Bouquets", "#f3e3ea", "#8f2450"], ["FITNESS GYM", "Day pass", "#161616", "#e2f03c"],
];
/** The shops found at the foot of a tower, as places in WIDE. */
export const IN_TOWERS = [2, 4, 4, 5, 8, 9, 12, 13, 19, 19, 20, 22, 23] as const;
const TALL: readonly (readonly [string, string, string])[] = [
  ["HOTEL", "#8f1414", "#fff0c0"], ["CLINIC", "#ffffff", "#0c7a4a"], ["CAFE", "#31211a", "#f0dcb8"], ["GYM", "#101010", "#e8f04a"], ["PARKING", "#1457a8", "#ffffff"], ["SPA", "#5a2a6e", "#ffe6fb"], ["DORM", "#e9c22c", "#262626"], ["GRILL", "#b22a12", "#ffffff"],
];
/** Hoardings on the roofs along the big roads: made-up pictures with a word or two. */
const POSTERS: readonly (readonly [string, string, string, string])[] = [
  ["Fresh every morning", "#f7b733", "#fc4a1a", "#ffffff"], ["Fly home for the holidays", "#1b6fb5", "#8fd3f4", "#ffffff"], ["Summer sale", "#e94e77", "#f7c59f", "#ffffff"], ["Now leasing", "#1f2a38", "#5a7186", "#f4e3b0"], ["Sarap!", "#a01616", "#f0592a", "#ffee9a"], ["Stay connected", "#3b2a86", "#9a5fd0", "#ffffff"],
];

/** Where each one lies in the picture: u, v of its lower left corner, and its width and height there. */
export type Place = readonly [number, number, number, number];
export const wideSigns: Place[] = [], tallSigns: Place[] = [], posters: Place[] = [];

const W = 2048, H = 2048;
let picture: THREE.CanvasTexture | null = null;

export function signPicture(): THREE.CanvasTexture {
  if (picture) return picture;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const ctx = c.getContext("2d");
  const place = (x: number, y: number, w: number, h: number): Place => [(x + 2) / W, 1 - (y + h - 2) / H, (w - 4) / W, (h - 4) / H];
  if (ctx) {
    ctx.fillStyle = "#777777";
    ctx.fillRect(0, 0, W, H);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const fit = (text: string, size: number, room: number, weight = 800) => {
      ctx.font = `${weight} ${size}px "Arial Narrow", "Roboto Condensed", Arial, sans-serif`;
      const w = ctx.measureText(text).width;
      if (w > room) ctx.font = `${weight} ${Math.floor((size * room) / w)}px "Arial Narrow", "Roboto Condensed", Arial, sans-serif`;
    };
    WIDE.forEach(([name, line, back, ink], i) => {
      const x = (i % 4) * 512, y = Math.floor(i / 4) * 128;
      ctx.fillStyle = back;
      ctx.fillRect(x, y, 512, 128);
      ctx.fillStyle = ink;
      if (i % 3 === 0) ctx.fillRect(x, y + 112, 512, 6);
      fit(name, 72, 450);
      ctx.fillText(name, x + 256, y + 48);
      fit(line, 28, 420, 600);
      ctx.fillText(line, x + 256, y + 94);
      wideSigns.push(place(x, y, 512, 128));
    });
    TALL.forEach(([name, back, ink], i) => {
      const x = i * 128, y = 768;
      ctx.fillStyle = back;
      ctx.fillRect(x, y, 128, 384);
      ctx.fillStyle = ink;
      const step = Math.min(84, 350 / name.length);
      ctx.font = `800 ${Math.floor(step * 0.95)}px Arial, sans-serif`;
      [...name].forEach((l, k) => ctx.fillText(l, x + 64, y + 192 + (k - (name.length - 1) / 2) * step));
      tallSigns.push(place(x, y, 128, 384));
    });
    POSTERS.forEach(([text, a, b, ink], i) => {
      const x = (i % 3) * 680, y = 1152 + Math.floor(i / 3) * 440, w = 680, h = 440;
      const g = ctx.createLinearGradient(x, y, x + w, y + h);
      g.addColorStop(0, a);
      g.addColorStop(1, b);
      ctx.fillStyle = g;
      ctx.fillRect(x, y, w, h);
      // soft round shapes stand for the product
      for (let k = 0; k < 5; k++) {
        ctx.globalAlpha = 0.16 + k * 0.05;
        ctx.fillStyle = k % 2 ? "#ffffff" : b;
        ctx.beginPath();
        ctx.arc(x + w * (0.62 + 0.09 * Math.sin(k * 2.1 + i)), y + h * (0.55 + 0.12 * Math.cos(k * 1.7 + i)), h * (0.42 - k * 0.065), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      ctx.fillStyle = ink;
      ctx.textAlign = "left";
      fit(text, 84, w * 0.8);
      ctx.fillText(text, x + 36, y + h * 0.2);
      ctx.textAlign = "center";
      posters.push(place(x, y, w, h));
    });
  }
  picture = new THREE.CanvasTexture(c);
  picture.colorSpace = THREE.SRGBColorSpace;
  picture.anisotropy = 8;
  return picture;
}

/** A board one metre wide and high, facing +z; the picture shows on its front and back. */
export function boardGeometry(): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(1, 1, 1);
  const uv = g.getAttribute("uv"), n = g.getAttribute("normal");
  // the edges take one colour from the rim of the picture
  for (let i = 0; i < uv.count; i++) if (Math.abs(n.getZ(i)) < 0.5) uv.setXY(i, 0.01, 0.5);
  return g;
}

/** `place` (instanced): which part of the picture. The boards are lit from inside after dark. */
export function signMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ map: signPicture(), roughness: 0.55 });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uNight = atmosphere.uNight;
    sh.uniforms.uNoise = atmosphere.uNoise;
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec4 place;\nvarying vec2 vSignAt;\nvarying float vSignLit;")
      .replace("#include <uv_vertex>", "#include <uv_vertex>\nvMapUv = place.xy + uv * place.zw;\nvSignAt = instanceMatrix[ 3 ].xz * 0.13 + uv * 0.4;\nvSignLit = step( 0.35, fract( instanceMatrix[ 3 ].x * 7.13 + instanceMatrix[ 3 ].z * 3.77 ) );");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vSignAt;\nvarying float vSignLit;\nuniform float uNight;\nuniform sampler2D uNoise;")
      // sun-bleached and streaked
      .replace("#include <map_fragment>", "#include <map_fragment>\ndiffuseColor.rgb = mix( diffuseColor.rgb, vec3( dot( diffuseColor.rgb, vec3( 0.33 ) ) ) * 1.1, 0.22 ) * mix( 0.72, 1.0, texture2D( uNoise, vSignAt ).r );")
      .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * uNight * mix( 0.25, 1.35, vSignLit );");
  };
  m.customProgramCacheKey = () => "signs";
  return m;
}
