import { Effect, EffectAttribute } from "postprocessing";
import * as THREE from "three";
import { METRO_ORIGIN } from "./metro";
import { toLocal } from "@/lib/city";
import type { Ground } from "./ground";

/** Ground height above the sea (m) and its colour; in between they blend. Blue to red stays readable for colour-blind people. */
export const HEIGHT_STOPS: readonly [number, string][] = [
  [0, "#2f55a4"],
  [5, "#5d95cf"],
  [10, "#a9d5e6"],
  [20, "#fbf2b7"],
  [35, "#f6a65a"],
  [50, "#dd5432"],
  [80, "#9c1626"],
];

const N = HEIGHT_STOPS.length;

/**
 * Colours the finished picture by how high the ground lies at each spot: every pixel is traced back to its
 * place in the city, and the height there is looked up. So streets, roofs and trees all take the colour, with
 * their own light and shade; towers only take it at their foot. The bay and the land beyond the grid stay as they are.
 */
export class HeightColours extends Effect {
  constructor(camera: THREE.Camera, ground: Ground, center: { lat: number; lng: number }, datum: number) {
    const g = ground.fine;
    const half = new Uint16Array(g.h.length);
    for (let i = 0; i < half.length; i++) half[i] = THREE.DataUtils.toHalfFloat(g.h[i]);
    const tex = new THREE.DataTexture(half, g.nx, g.ny, THREE.RedFormat, THREE.HalfFloatType);
    tex.minFilter = tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    const [ox, oz] = toLocal(METRO_ORIGIN, center.lat, center.lng);
    super(
      "HeightColours",
      /* glsl */ `
      uniform highp sampler2D uHeights;
      uniform highp vec4 uGrid;   // west, north, width, depth of the grid
      uniform vec2 uCells;
      uniform highp vec3 uShift;  // from the scene to metres from the metro origin, and over the sea
      uniform highp mat4 uUnproject;
      uniform highp mat4 uCamera;
      uniform float uAt[${N}];
      uniform vec3 uColour[${N}];

      void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor) {
        outputColor = inputColor;
        if (depth >= 1.0) return;
        highp vec4 p = uUnproject * vec4(vec3(uv, depth) * 2.0 - 1.0, 1.0);
        highp vec3 at = (uCamera * vec4(p.xyz / p.w, 1.0)).xyz + uShift;
        vec2 f = (at.xz - uGrid.xy) / uGrid.zw;
        vec2 rim = min(f, 1.0 - f) * uGrid.zw;
        float inside = smoothstep(0.0, 400.0, min(rim.x, rim.y));
        if (inside <= 0.0) return;
        float h = texture2D(uHeights, (f * (uCells - 1.0) + 0.5) / uCells).r;
        vec3 tint = uColour[0];
        for (int i = 1; i < ${N}; i++) tint = mix(tint, uColour[i], clamp((h - uAt[i - 1]) / (uAt[i] - uAt[i - 1]), 0.0, 1.0));
        float light = sqrt(dot(inputColor.rgb, vec3(0.2126, 0.7152, 0.0722)));
        float low = 1.0 - 0.72 * smoothstep(14.0, 45.0, at.y - h);
        float land = smoothstep(0.05, 0.4, h);
        outputColor.rgb = mix(inputColor.rgb, tint * mix(0.12, 1.5, light), 0.84 * low * land * inside);
      }`,
      {
        attributes: EffectAttribute.DEPTH,
        uniforms: new Map<string, THREE.Uniform>([
          ["uHeights", new THREE.Uniform(tex)],
          ["uGrid", new THREE.Uniform(new THREE.Vector4(g.x0, g.z0, (g.nx - 1) * g.step, (g.ny - 1) * g.step))],
          ["uCells", new THREE.Uniform(new THREE.Vector2(g.nx, g.ny))],
          ["uShift", new THREE.Uniform(new THREE.Vector3(ox, datum, oz))],
          // the camera's own matrices, so they follow it
          ["uUnproject", new THREE.Uniform(camera.projectionMatrixInverse)],
          ["uCamera", new THREE.Uniform(camera.matrixWorld)],
          ["uAt", new THREE.Uniform(HEIGHT_STOPS.map(([m]) => m))],
          ["uColour", new THREE.Uniform(HEIGHT_STOPS.map(([, c]) => new THREE.Color(c)))],
        ]),
      },
    );
  }

  override dispose() {
    (this.uniforms.get("uHeights")?.value as THREE.Texture | undefined)?.dispose();
    super.dispose();
  }
}
