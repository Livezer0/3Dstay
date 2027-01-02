import * as THREE from "three";
import { atmosphere, LAMP_LIGHT_GLSL } from "./atmosphere";

/** The low houses outside the open district: two shapes and one material, drawn as instances whose colour is the roof's. */

/** Which houses get a pitched roof: most of the small ones. `i` is any number that differs from house to house. */
export const isPitched = (i: number, width: number, height: number) => height < 7.5 && width < 22 && (i * 0.618) % 1 < 0.72;

/** A box 1 m wide, deep and high, without a floor. */
export function flatHouse(): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(1, 1, 1);
  g.translate(0, 0.5, 0);
  // the third of the box's six groups of six indices is +y, the fourth is -y
  const idx = Array.from(g.index?.array ?? []);
  idx.splice(18, 6);
  g.setIndex(idx);
  g.clearGroups();
  return g;
}

/** How much of a pixel, w wide at x, falls in the band lo-hi that repeats at every whole number. */
const BAND_GLSL = /* glsl */ `
float band( float x, float w, float lo, float hi ) {
  float a = x - w * 0.5, b = x + w * 0.5;
  float ia = floor( a ) * ( hi - lo ) + clamp( fract( a ) - lo, 0.0, hi - lo );
  float ib = floor( b ) * ( hi - lo ) + clamp( fract( b ) - lo, 0.0, hi - lo );
  return ( ib - ia ) / w;
}`;

/** A house 1 m wide, deep and high: walls up to 0.7 and a pitched roof along its length, reaching a little past the walls. */
export function gableHouse(): THREE.BufferGeometry {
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

export function houseMaterial() {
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
      .replace("#include <common>", "#include <common>\nvarying float vRoof;\nvarying float vUp;\nvarying float vAlong;\nvarying float vHouse;\nvarying vec3 vAt;\nuniform float uNight;\nuniform sampler2D uNoise;\n" + BAND_GLSL + LAMP_LIGHT_GLSL)
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        // plastered walls from grey to cream with a row of windows on each floor; roofs keep their own colour, streaked by rain
        vec3 wall = mix( vec3( 0.24, 0.245, 0.25 ), vec3( 0.68, 0.67, 0.64 ), vHouse );
        float paint = fract( vHouse * 41.7 );
        wall = mix( wall, paint < 0.05 ? vec3( 0.55, 0.42, 0.2 ) : paint < 0.09 ? vec3( 0.42, 0.24, 0.2 ) : paint < 0.13 ? vec3( 0.25, 0.4, 0.45 ) : wall, 0.75 );
        wall *= mix( 0.62, 1.0, smoothstep( 0.0, 4.0, vAt.y ) );
        // a window covers its share of a pixel, so that far walls keep rows of windows and do not flicker
        vec2 at = vec2( vAlong / 2.7 + 0.5, vAt.y / 3.0 ), wide = fwidth( at ) + 0.02;
        float pane = band( at.x, wide.x, 0.27, 0.73 ) * band( at.y, wide.y, 0.32, 0.76 ) * step( 0.0, vAt.y );
        wall *= 1.0 - 0.74 * pane;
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
