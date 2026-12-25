import * as THREE from "three";
import type { DayLight } from "./timeOfDay";

/**
 * What the sky, the water and the city lights share: one set of uniforms, updated from the time slider,
 * and the GLSL that turns them into a sky colour. The water mirrors exactly the sky that is drawn above it.
 */
export const atmosphere = {
  uTime: { value: 0 },
  uSunDir: { value: new THREE.Vector3(0, 1, 0) },
  uSunCol: { value: new THREE.Color("#ffffff") },
  uZenith: { value: new THREE.Color("#4f86c6") },
  uHorizon: { value: new THREE.Color("#b8cde4") },
  uGlow: { value: new THREE.Color("#ffffff") },
  uCloudLit: { value: new THREE.Color("#ffffff") },
  uCloudShade: { value: new THREE.Color("#9aa8b8") },
  uCloudCover: { value: 0.5 },
  uNight: { value: 0 },
  uDisc: { value: 1 },
  uNoise: { value: null as THREE.Texture | null },
};

export function setAtmosphere(light: DayLight) {
  const a = atmosphere;
  a.uSunDir.value.set(...light.sun).normalize();
  a.uSunCol.value.set(light.sunColor).multiplyScalar(Math.min(1, light.sunI / 3));
  a.uZenith.value.set(light.zenith).multiplyScalar(light.skyI);
  a.uHorizon.value.set(light.fog);
  a.uGlow.value.set(light.glow);
  a.uCloudLit.value.set(light.cloudLit);
  a.uCloudShade.value.set(light.cloudShade);
  a.uCloudCover.value = light.cloudCover;
  a.uNight.value = Math.min(1, light.windows / 0.65);
  a.uDisc.value = light.disc;
  a.uNoise.value ??= noiseTexture();
}

export const SKY_UNIFORMS_GLSL = /* glsl */ `
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uSunCol;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uGlow;
uniform float uNight;
uniform sampler2D uNoise;
vec3 skyGradient( vec3 d ) {
  float y = clamp( d.y, 0.0, 1.0 );
  vec3 col = mix( uHorizon, uZenith, 1.0 - pow( 1.0 - y, 3.2 ) );
  float c = max( dot( d, uSunDir ), 0.0 );
  // the sky brightens around the sun, most of all when it is low
  col += uGlow * ( pow( c, 6.0 ) * 0.16 + pow( c, 48.0 ) * 0.3 ) * ( 1.0 - uNight * 0.9 );
  return col;
}`;

/** The colour of the street lamps at a place: mostly sodium orange, whiter along some avenues. */
export const LAMP_LIGHT_GLSL = /* glsl */ `
vec3 lampLight( vec2 at, sampler2D clouds ) {
  return mix( vec3( 1.0, 0.5, 0.16 ), vec3( 1.0, 0.8, 0.56 ), smoothstep( 0.42, 0.72, texture2D( clouds, at / 2600.0 ).r ) );
}
/** The same light seen from down in the street, \`away\` metres off: a phone held there exposes for it and takes out most of the orange. */
vec3 lampSeen( vec3 lamp, float away ) {
  float street = 1.0 - smoothstep( 60.0, 290.0, away );
  return mix( lamp, mix( lamp, vec3( 0.95, 0.76, 0.56 ), 0.62 ) * 0.42, street );
}`;

let noise: THREE.DataTexture | null = null;
/** Tileable cloud-like noise (R: 6 octaves, G: the fine ones only), used for clouds, wear and murk. */
export function noiseTexture(): THREE.DataTexture {
  if (noise) return noise;
  const S = 512;
  const grid = (n: number, seed: number) => {
    let s = seed >>> 0;
    const g = new Float32Array(n * n);
    for (let i = 0; i < g.length; i++) {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      g[i] = s / 4294967296;
    }
    return g;
  };
  const octaves = [4, 8, 16, 32, 64, 128].map((n, i) => ({ n, g: grid(n, 91 + i * 57), a: Math.pow(0.55, i) }));
  const data = new Uint8Array(S * S * 4);
  const smooth = (t: number) => t * t * (3 - 2 * t);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      let all = 0, fine = 0, sumAll = 0, sumFine = 0;
      octaves.forEach(({ n, g, a }, k) => {
        const fx = (x / S) * n, fy = (y / S) * n;
        const x0 = Math.floor(fx), y0 = Math.floor(fy);
        const tx = smooth(fx - x0), ty = smooth(fy - y0);
        const x1 = (x0 + 1) % n, y1 = (y0 + 1) % n;
        const v = (g[y0 * n + x0] * (1 - tx) + g[y0 * n + x1] * tx) * (1 - ty) + (g[y1 * n + x0] * (1 - tx) + g[y1 * n + x1] * tx) * ty;
        all += v * a;
        sumAll += a;
        if (k >= 3) {
          fine += v * a;
          sumFine += a;
        }
      });
      const i = (y * S + x) * 4;
      data[i] = Math.max(0, Math.min(255, ((all / sumAll - 0.5) * 1.9 + 0.5) * 255));
      data[i + 1] = Math.max(0, Math.min(255, ((fine / sumFine - 0.5) * 1.7 + 0.5) * 255));
      data[i + 3] = 255;
    }
  }
  noise = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  noise.wrapS = noise.wrapT = THREE.RepeatWrapping;
  noise.generateMipmaps = true;
  noise.minFilter = THREE.LinearMipmapLinearFilter;
  noise.magFilter = THREE.LinearFilter;
  noise.anisotropy = 4;
  noise.needsUpdate = true;
  return noise;
}

/** Adds the shared uniforms to a patched built-in material. */
export function withAtmosphere(uniforms: Record<string, THREE.IUniform>) {
  Object.assign(uniforms, atmosphere);
}
