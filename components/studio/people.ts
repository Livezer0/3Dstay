import * as THREE from "three";
import { atmosphere } from "./atmosphere";
import { OUTFIT } from "./streetModels";

/** Who is about, as in people.glb (scripts/blender/street/build_people.py), and how tall next to its 1.65 m. */
export const FOLK = [
  { name: "office", size: 1.02 },
  { name: "tee", size: 0.94 },
  { name: "shorts", size: 1.0 },
  { name: "clerk", size: 0.95 },
  { name: "jeans", size: 1.02 },
  { name: "skirt", size: 0.94 },
  { name: "umbrella", size: 0.94 },
] as const;

/** Metres walked in two steps, after which the walk repeats. */
export const STRIDE_M = 1.43;

/** Hip, knee, shoulder and elbow of every figure: height and place forward (build_people.py prints them). */
const JOINTS = "const vec2 HIP = vec2( 0.867, - 0.015 ), KNEE = vec2( 0.465, 0.018 ), SHOULDER = vec2( 1.303, 0.01 ), ELBOW = vec2( 1.067, - 0.016 );";

/**
 * Clothes and a walk. `stride` per person: metres walked, 1 while walking (0 standing), and a number of their own for
 * skin and trousers. The steps follow the distance walked, so feet do not slide.
 */
export function peopleMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.82, metalness: 0 });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uNight = atmosphere.uNight;
    sh.vertexShader = sh.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        attribute vec4 part;
        attribute vec4 limb;
        attribute vec3 stride;
        varying vec3 vOwn;
        ${JOINTS}
        ${OUTFIT}
        // turns (height, forward) about a joint; positive swings what hangs below it forwards
        vec2 swing( vec2 p, vec2 joint, float a ) {
          vec2 d = p - joint;
          return joint + vec2( d.x * cos( a ) + d.y * sin( a ), d.y * cos( a ) - d.x * sin( a ) );
        }
        vec4 pace;`,
      )
      .replace(
        "#include <beginnormal_vertex>",
        `#include <beginnormal_vertex>
        {
          float step_ = stride.x * ${(6.2831853 / STRIDE_M).toFixed(5)}, side = limb.x < 0.0 ? - 1.0 : 1.0, armSide = limb.z < 0.0 ? - 1.0 : 1.0;
          float leg = sin( step_ ) * side, arm = - sin( step_ ) * armSide;
          float lift = max( 0.0, cos( step_ + 0.35 ) * side );
          pace = vec4( ( leg * 0.4 + 0.06 ) * abs( limb.x ), - ( 0.1 + lift * lift * 0.95 ) * limb.y, ( arm * 0.36 - 0.04 ) * abs( limb.z ), ( 0.12 + max( arm, 0.0 ) * 0.4 ) * limb.w ) * stride.y;
          objectNormal.yz = swing( objectNormal.yz, vec2( 0.0 ), pace.x + pace.y + pace.z + pace.w );
        }`,
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        transformed.yz = swing( swing( transformed.yz, KNEE, pace.y ), HIP, pace.x );
        transformed.yz = swing( swing( transformed.yz, ELBOW, pace.w ), SHOULDER, pace.z );
        transformed.y += ( cos( stride.x * ${(12.5663706 / STRIDE_M).toFixed(5)} ) * 0.014 - 0.022 ) * stride.y;
        #ifdef USE_INSTANCING_COLOR
          vOwn = outfit( part, instanceColor.rgb, stride.z );
        #else
          vOwn = part.rgb;
        #endif`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform float uNight;\nvarying vec3 vOwn;")
      .replace("#include <color_fragment>", "diffuseColor.rgb *= vOwn;")
      .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vec3( 1.0, 0.76, 0.54 ) * 0.4 * uNight;");
  };
  m.customProgramCacheKey = () => "people";
  return m;
}

/** What people wear: mostly plain, some bright. */
export const SHIRTS = ["#e8e8e4", "#dfe3e8", "#1d1f23", "#2a3550", "#8a8f94", "#7d1f24", "#3f6d8f", "#c9b48a", "#2f5a3e", "#d7c64a", "#c77a8a", "#e8e8e4", "#33363a", "#5a4b7a"].map((c) => new THREE.Color(c));
