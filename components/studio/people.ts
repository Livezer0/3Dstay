import * as THREE from "three";
import { atmosphere } from "./atmosphere";
import { paintWhiteParts, Shape, type Rgb } from "./shapes";

/** A few builds and outfits; the shirt takes the instance's colour. Everyone faces +z and stands on y = 0. */
export const FOLK = ["office", "casual", "dress", "umbrella"] as const;
export type Folk = (typeof FOLK)[number];

const SKIN: Rgb = [0.5, 0.3, 0.2], HAIR: Rgb = [0.012, 0.01, 0.009], SHIRT: Rgb = [1, 1, 1];
const LEGS: Record<Folk, { cloth: Rgb; shorts: boolean; skirt: boolean; long: boolean }> = {
  office: { cloth: [0.045, 0.048, 0.06], shorts: false, skirt: false, long: false },
  casual: { cloth: [0.09, 0.13, 0.22], shorts: true, skirt: false, long: false },
  dress: { cloth: [0.07, 0.065, 0.075], shorts: false, skirt: true, long: true },
  umbrella: { cloth: [0.09, 0.12, 0.19], shorts: false, skirt: false, long: true },
};

/** Tags: 1 and -1 the left and right leg, 2 and -2 the arms that swing against them, 3 the umbrella. */
export function personGeometry(kind: Folk): THREE.BufferGeometry {
  const s = new Shape(), { cloth, shorts, skirt, long } = LEGS[kind];
  for (const k of [-1, 1]) {
    const x = k * 0.09, shin = shorts || skirt ? SKIN : cloth;
    s.frustum([x - 0.05, x + 0.05, -0.05, 0.06], 0.06, [x - 0.062, x + 0.062, -0.065, 0.07], 0.48, shin, shin, k);
    s.frustum([x - 0.064, x + 0.064, -0.068, 0.072], 0.48, [x - 0.085, x + 0.085, -0.09, 0.09], 0.9, cloth, cloth, k);
    s.box(x - 0.05, 0, -0.07, x + 0.05, 0.07, 0.17, [0.03, 0.028, 0.026], [0.03, 0.028, 0.026], k);
    s.frustum([k * 0.255 - 0.035, k * 0.255 + 0.035, -0.04, 0.04], 0.78, [k * 0.225 - 0.045, k * 0.225 + 0.045, -0.05, 0.05], 1.14, SKIN, SKIN, k * 2);
    s.frustum([k * 0.225 - 0.052, k * 0.225 + 0.052, -0.055, 0.055], 1.12, [k * 0.2 - 0.05, k * 0.2 + 0.05, -0.055, 0.055], 1.42, SHIRT, SHIRT, k * 2);
  }
  if (skirt) s.frustum([-0.22, 0.22, -0.18, 0.18], 0.52, [-0.15, 0.15, -0.1, 0.1], 0.98, cloth);
  s.frustum([-0.155, 0.155, -0.1, 0.1], 0.88, [-0.15, 0.15, -0.095, 0.095], 1.08, SHIRT).frustum([-0.15, 0.15, -0.095, 0.095], 1.08, [-0.19, 0.19, -0.1, 0.1], 1.38, SHIRT).frustum([-0.19, 0.19, -0.1, 0.1], 1.38, [-0.07, 0.07, -0.06, 0.06], 1.46, SHIRT);
  s.box(-0.045, 1.42, -0.045, 0.045, 1.52, 0.045, SKIN);
  s.hull([[-0.09, 0.055, 1.52, 1.68], [-0.02, 0.078, 1.49, 1.72], [0.07, 0.07, 1.5, 1.7], [0.1, 0.04, 1.53, 1.66]], SKIN);
  s.hull([[-0.125, 0.06, long ? 1.3 : 1.53, 1.7], [-0.05, 0.092, long ? 1.38 : 1.57, 1.75], [0.055, 0.082, 1.66, 1.755], [0.1, 0.05, 1.67, 1.72]], HAIR);
  if (kind === "umbrella") {
    s.drum(0.24, 0.12, 1.0, 2.02, 0.01, 0.01, [0.1, 0.1, 0.1], null, 5, 3);
    s.drum(0.24, 0.12, 1.84, 2.1, 0.56, 0, [0.05, 0.07, 0.14], null, 8, 3);
  }
  if (kind === "office" || kind === "dress") s.box(k0(kind), 0.72, -0.12, k0(kind) + 0.07, 1.02, 0.14, [0.06, 0.035, 0.02]);
  return s.build("limb", 0.9);
}

const k0 = (kind: Folk) => (kind === "dress" ? -0.36 : 0.29);

/** Legs and arms swing with the distance walked, so feet do not slide. `stride`: 0 for those who stand. */
export function peopleMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 });
  m.onBeforeCompile = (sh) => {
    paintWhiteParts(sh);
    sh.uniforms.uNight = atmosphere.uNight;
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float limb;\nattribute vec2 stride;")
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        float isLeg = step( 0.5, abs( limb ) ) * step( abs( limb ), 1.5 ), isArm = step( 1.5, abs( limb ) ) * step( abs( limb ), 2.5 );
        float joint = isLeg * 0.9 + isArm * 1.4;
        float bend = sin( stride.x * 4.4 ) * sign( limb ) * ( isLeg * 0.42 - isArm * 0.36 ) * stride.y;
        float reachDown = position.y - joint;
        transformed.z += - reachDown * sin( bend ) * ( isLeg + isArm );
        transformed.y += reachDown * ( cos( bend ) - 1.0 ) * ( isLeg + isArm );`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform float uNight;")
      .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vec3( 1.0, 0.66, 0.36 ) * 0.3 * uNight;");
  };
  m.customProgramCacheKey = () => "people";
  return m;
}

/** What people wear: mostly plain, some bright. */
export const SHIRTS = ["#e8e8e4", "#dfe3e8", "#1d1f23", "#2a3550", "#8a8f94", "#7d1f24", "#3f6d8f", "#c9b48a", "#2f5a3e", "#d7c64a", "#c77a8a", "#e8e8e4", "#33363a", "#5a4b7a"].map((c) => new THREE.Color(c));
