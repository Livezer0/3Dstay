import type * as THREE from "three";
import { mirrorNeighbours } from "./mirrorGlass";

/**
 * Facade textures paint the windows as dark panes on a lighter wall. Make those panes read as glass:
 * near-mirror smooth, so they pick up the sky and the neighbouring towers, as in photos of the CBD, and
 * use the texture as a bump map, so window reveals and balcony edges catch the light.
 * mirror: the glass also shows the towers around it (see mirrorGlass.ts).
 */
export function glassFacade(m: THREE.MeshStandardMaterial, mirror = false) {
  if (m.userData.glass) return;
  m.userData.glass = true;
  m.bumpMap = m.map;
  m.bumpScale = 2;
  m.onBeforeCompile = (shader) => {
    // A point just inside the wall, so each window-sized cell (3 m wide, one 3.4 m storey high) keeps
    // one hash even where a wall lies on a cell boundary.
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vCellPos;")
      .replace(
        "#include <project_vertex>",
        `#include <project_vertex>
        vCellPos = (modelMatrix * vec4(transformed, 1.0)).xyz - normalize(mat3(modelMatrix) * objectNormal) * 0.6;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec3 vCellPos;
        float cellHash(vec3 p) {
          p = fract(p * vec3(0.1031, 0.1030, 0.0973));
          p += dot(p, p.yxz + 33.33);
          return fract((p.x + p.y) * p.z);
        }`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        // at night only some flats and offices have their lights on, some warm, some cool
        float cell = cellHash(floor(vCellPos / vec3(3.0, 3.4, 3.0)));
        totalEmissiveRadiance *= step(0.42, cell) * mix(0.55, 1.15, fract(cell * 7.3));
        totalEmissiveRadiance *= mix(vec3(1.0), vec3(0.82, 0.9, 1.08), step(0.86, fract(cell * 13.7)));`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
        float glassLum = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
        float glassMask = 1.0 - smoothstep(0.04, 0.14, glassLum);
        roughnessFactor = mix(roughnessFactor, 0.05, glassMask);
        diffuseColor.rgb *= mix(1.0, 0.7, glassMask);`,
      )
      // the sky in the glass: stronger reflections than the soft ambient light the rest of the city gets
      .replace(
        "#include <lights_fragment_maps>",
        `#include <lights_fragment_maps>
        #if defined( RE_IndirectSpecular )
          radiance *= mix(1.0, 1.7, glassMask);
        #endif`,
      );
    if (mirror) mirrorNeighbours(shader);
  };
  m.customProgramCacheKey = () => (mirror ? "facade-mirror" : "facade-glass");
  m.needsUpdate = true;
}
