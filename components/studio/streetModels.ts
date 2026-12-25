import * as THREE from "three";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { atmosphere } from "./atmosphere";

/**
 * The close-up models of the street (public/models/street, made by scripts/blender/street): fetched once, the first
 * time a visitor comes down near a street. Until they are here, and beyond a hundred metres or so, the plain
 * shapes of vehicles.ts and people.ts stand in.
 */
export interface StreetModels {
  shapes: Map<string, THREE.BufferGeometry>;
}
export interface VehicleModels extends StreetModels {
  color: THREE.Texture;
  mask: THREE.Texture;
}

const BASE = "/models/street/";

/** Fetches once; after a failure (null) the next caller tries again, and the plain shapes stay meanwhile. */
function once<T>(get: () => Promise<T>): () => Promise<T | null> {
  let pending: Promise<T | null> | null = null;
  return () =>
    (pending ??= get().catch(() => {
      pending = null;
      return null;
    }));
}

export const loadPeople = once(async (): Promise<StreetModels> => ({ shapes: await shapesOf("people.glb") }));

export const loadVehicles = once(async (): Promise<VehicleModels> => {
  const [shapes, color, mask] = await Promise.all([shapesOf("vehicles.glb"), picture("vehicles.webp", THREE.SRGBColorSpace), picture("vehicles-mask.webp", THREE.NoColorSpace)]);
  return { shapes, color, mask };
});

async function picture(file: string, space: THREE.ColorSpace): Promise<THREE.Texture> {
  const t = await new THREE.TextureLoader().loadAsync(BASE + file);
  t.flipY = false;
  t.colorSpace = space;
  t.anisotropy = 8;
  return t;
}

async function shapesOf(file: string): Promise<Map<string, THREE.BufferGeometry>> {
  const draco = new DRACOLoader().setDecoderPath("/draco/");
  try {
    const gltf = await new GLTFLoader().setDRACOLoader(draco).loadAsync(BASE + file);
    const shapes = new Map<string, THREE.BufferGeometry>();
    gltf.scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh) || !(o.geometry instanceof THREE.BufferGeometry)) return;
      // the corners' colours carry a code in their fourth number (OUTFIT), so three must not take them for plain colours
      o.geometry.setAttribute("part", o.geometry.getAttribute("color"));
      o.geometry.deleteAttribute("color");
      const limb = o.geometry.getAttribute("_limb");
      if (limb) {
        o.geometry.setAttribute("limb", limb);
        o.geometry.deleteAttribute("_limb");
      }
      shapes.set(o.name, o.geometry);
    });
    return shapes;
  } finally {
    draco.dispose();
  }
}

/** Skin and clothes from a corner's code (see build_people.py): `outfit(part, top, h)`, h a number per person from 0 to 1. */
export const OUTFIT = `
const vec3 LOWER[8] = vec3[8]( vec3( 0.045, 0.06, 0.1 ), vec3( 0.02, 0.022, 0.026 ), vec3( 0.075, 0.1, 0.16 ), vec3( 0.03, 0.03, 0.034 ), vec3( 0.26, 0.2, 0.13 ), vec3( 0.12, 0.12, 0.125 ), vec3( 0.03, 0.04, 0.07 ), vec3( 0.16, 0.2, 0.27 ) );
const vec3 UPPER[10] = vec3[10]( vec3( 0.7, 0.7, 0.68 ), vec3( 0.03, 0.032, 0.036 ), vec3( 0.25, 0.27, 0.29 ), vec3( 0.04, 0.07, 0.17 ), vec3( 0.36, 0.05, 0.045 ), vec3( 0.03, 0.12, 0.08 ), vec3( 0.55, 0.3, 0.06 ), vec3( 0.12, 0.26, 0.42 ), vec3( 0.02, 0.02, 0.022 ), vec3( 0.4, 0.38, 0.33 ) );
vec3 upper( float h ) { return UPPER[ int( fract( h * 7.13 ) * 9.99 ) ]; }
vec3 outfit( vec4 p, vec3 top, float h ) {
  if ( p.a < 0.12 ) return p.rgb;
  if ( p.a < 0.37 ) return p.rgb * mix( vec3( 0.62, 0.58, 0.55 ), vec3( 1.3, 1.36, 1.42 ), fract( h * 5.71 ) );
  if ( p.a < 0.62 ) return p.rgb * top;
  return p.rgb * LOWER[ int( fract( h * 3.37 ) * 7.99 ) ];
}`;

/**
 * Car paint, glass, rubber and lamps from the two pictures: the mask's red takes the instance's colour, green is
 * gloss, blue the lamps. `lit`: they burn after dark. Riders are dressed by the instanced `seed` (0-1).
 */
export function carMaterial(models: VehicleModels, lit: boolean): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ map: models.color, roughness: 1, metalness: 0, alphaTest: 0.5, envMapIntensity: 1.6 });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uMask = { value: models.mask };
    sh.uniforms.uNight = atmosphere.uNight;
    sh.uniforms.uLit = { value: lit ? 1 : 0 };
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", `#include <common>\nattribute vec4 part;\nattribute float seed;\nvarying vec3 vOwn;${OUTFIT}`)
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvOwn = outfit( part, upper( seed ), seed );");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform sampler2D uMask;\nuniform float uNight;\nuniform float uLit;\nvarying vec3 vOwn;\nvec3 part;")
      // a low threshold for the paint, so that no light edge is left round windows and lamps
      .replace("#include <color_fragment>", "part = texture2D( uMask, vMapUv ).rgb;\ndiffuseColor.rgb *= vOwn;\n#ifdef USE_COLOR\ndiffuseColor.rgb *= mix( vec3( 1.0 ), vColor.rgb, smoothstep( 0.05, 0.4, part.r ) );\n#endif")
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = mix( 0.95, 0.09, part.g );")
      // the street's own darkness in the lower half of what paint and glass mirror: the sky picture knows no buildings
      .replace(
        "#include <lights_fragment_maps>",
        `#include <lights_fragment_maps>
        {
          float upwards = inverseTransformDirection( reflect( - geometryViewDir, normal ), viewMatrix ).y;
          radiance *= mix( vec3( 0.36, 0.35, 0.34 ), vec3( 1.0 ), smoothstep( 0.02, 0.5, upwards ) );
        }`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        totalEmissiveRadiance += ( smoothstep( 0.6, 0.95, part.b ) * vec3( 7.0, 6.4, 5.4 ) + smoothstep( 0.3, 0.05, part.b ) * vec3( 2.2, 0.06, 0.03 ) ) * uNight * uLit;
        totalEmissiveRadiance += ( diffuseColor.rgb * 0.34 + 0.012 ) * vec3( 1.0, 0.76, 0.54 ) * uNight; // the street lamps on it`,
      );
  };
  m.customProgramCacheKey = () => "street-car";
  return m;
}
