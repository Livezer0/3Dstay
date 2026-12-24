import * as THREE from "three";
import { atmosphere, LAMP_LIGHT_GLSL } from "./atmosphere";
import { mirrorNeighbours } from "./mirrorGlass";

/** Facade materials: glass that mirrors the city, windows that light up one by one, street light on the lower floors. */

/** Height over the street, stored per vertex as 255 at the pavement down to 0 at this many metres (DistrictModel.tsx). */
export const NEAR_STREET_M = 48;

const STREET_VERT = (shader: { vertexShader: string }) => {
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", "#include <common>\nattribute float street;\nvarying float vStreet;\nvarying vec3 vCellPos;")
    .replace("#include <begin_vertex>", "#include <begin_vertex>\nvStreet = street;")
    // A point just inside the wall, so each window-sized cell (3 m wide, one 3.4 m storey high) keeps
    // one hash even where a wall lies on a cell boundary.
    .replace(
      "#include <project_vertex>",
      `#include <project_vertex>
      vCellPos = (modelMatrix * vec4(transformed, 1.0)).xyz - normalize(mat3(modelMatrix) * objectNormal) * 0.6;`,
    );
};

const STREET_COMMON = `#include <common>
varying float vStreet;
varying vec3 vCellPos;
uniform float uNight;
uniform sampler2D uNoise;
${LAMP_LIGHT_GLSL}`;

/** After dark the lamps and shop fronts light the first floors, fading out some ten storeys up. */
const STREET_GLOW = `
totalEmissiveRadiance += diffuseColor.rgb * lampLight( vCellPos.xz, uNoise ) * uNight * ( pow( vStreet, 4.0 ) * 0.8 + pow( vStreet, 16.0 ) * 1.3 ) * mix( 0.45, 1.3, texture2D( uNoise, vCellPos.xz / 310.0 ).r );`;

/**
 * Facade textures paint the windows as dark panes on a lighter wall. Make those panes read as glass:
 * near-mirror smooth, so they pick up the sky and the neighbouring towers, as in photos of the CBD, and
 * use the texture as a bump map, so window reveals and balcony edges catch the light.
 * mirror: how much of the city around it the glass shows, 0–1 (see mirrorGlass.ts).
 */
export function glassFacade(m: THREE.MeshStandardMaterial, mirror: number) {
  if (m.userData.glass) return;
  m.userData.glass = true;
  m.bumpMap = m.map;
  m.bumpScale = 2;
  // offices leave whole floors on for the cleaners; homes light up here and there
  const own = { uOffice: { value: m.name.startsWith("facade_condo") ? 0 : 1 }, uMirror: { value: mirror } };
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = atmosphere.uNight;
    shader.uniforms.uNoise = atmosphere.uNoise;
    Object.assign(shader.uniforms, own);
    STREET_VERT(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `${STREET_COMMON}
        uniform float uOffice;
        float cellHash(vec3 p) {
          p = fract(p * vec3(0.1031, 0.1030, 0.0973));
          p += dot(p, p.yxz + 33.33);
          return fract((p.x + p.y) * p.z);
        }`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        // only some rooms have their lights on: a few busy floors, single rooms elsewhere, no two alike
        vec3 room = floor(vCellPos / vec3(3.0, 3.4, 3.0));
        float cell = cellHash(room);
        float busy = cellHash(vec3(floor(vCellPos.x / 42.0), room.y, floor(vCellPos.z / 42.0)) + 5.0);
        float share = mix(mix(0.1, 0.32, busy), 0.08 + 0.75 * pow(busy, 5.0), uOffice);
        share *= mix(1.0, 1.7, smoothstep(0.8, 1.0, uNight)); // more of them as the evening gets darker
        float on = step(1.0 - share, cell);
        // the ceiling lights show at the top of the window; in offices the desks below stay dark
        float high = fract(vCellPos.y / 3.4);
        float lamp = mix(mix(0.5, 1.2, high), mix(0.07, 1.3, smoothstep(0.42, 0.62, high)), uOffice);
        totalEmissiveRadiance *= on * mix(0.2, 1.15, pow(fract(cell * 57.3), 1.8)) * lamp;
        float tone = fract(cell * 91.7);
        totalEmissiveRadiance *= tone < mix(0.55, 0.3, uOffice) ? vec3(1.0, 0.78, 0.5) : tone < 0.72 ? vec3(1.0, 0.95, 0.84) : vec3(0.72, 0.95, 1.0);
        ${STREET_GLOW}`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
        float glassLum = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
        // office glass is often drawn in a lighter, tinted blue or green: that is glass too, not paint
        float glassMask = 1.0 - smoothstep(mix(0.04, 0.12, uOffice), mix(0.14, 0.34, uOffice), glassLum);
        roughnessFactor = mix(roughnessFactor, 0.05, glassMask);
        diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(glassLum), diffuseColor.rgb, 0.72) * mix(0.7, 0.55, uOffice), glassMask);`,
      )
      // the sky in the glass: stronger reflections than the soft ambient light the rest of the city gets
      .replace(
        "#include <lights_fragment_maps>",
        `#include <lights_fragment_maps>
        #if defined( RE_IndirectSpecular )
          radiance *= mix(1.0, 1.7, glassMask);
        #endif`,
      );
    mirrorNeighbours(shader);
  };
  m.customProgramCacheKey = () => "facade-glass";
  m.needsUpdate = true;
}

/** Plain parts of a facade (slab edges, mullions, painted panels): only the street light from below. */
export function litFromStreet(m: THREE.MeshStandardMaterial) {
  if (m.userData.glass) return;
  m.userData.glass = true;
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = atmosphere.uNight;
    shader.uniforms.uNoise = atmosphere.uNoise;
    STREET_VERT(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", STREET_COMMON)
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>\n${STREET_GLOW}`);
  };
  m.customProgramCacheKey = () => "facade-plain";
  m.needsUpdate = true;
}
