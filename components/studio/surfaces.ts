import * as THREE from "three";
import { atmosphere, LAMP_LIGHT_GLSL, SKY_UNIFORMS_GLSL, withAtmosphere } from "./atmosphere";

/** Shader patches for the ground surfaces: water that mirrors the sky, and streets with traffic wear. */

let waves: THREE.DataTexture | null = null;
/** Tileable wind-ripple normals: many small sine waves, most of them running with the south-west wind. */
function wavesTexture(): THREE.DataTexture {
  if (waves) return waves;
  const S = 256;
  let s = 29;
  const r = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const list = Array.from({ length: 34 }, () => {
    const k = 2 + Math.pow(r(), 1.6) * 26;
    const a = 0.7 + (r() - 0.5) * 2.3;
    const kx = Math.round(Math.cos(a) * k), ky = Math.round(Math.sin(a) * k);
    return { kx: kx || 1, ky, a: 1 / Math.pow(k, 1.05), ph: r() * Math.PI * 2 };
  });
  const data = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      let dx = 0, dy = 0;
      for (const w of list) {
        const c = Math.cos(((w.kx * x + w.ky * y) / S) * Math.PI * 2 + w.ph) * w.a;
        dx += c * w.kx;
        dy += c * w.ky;
      }
      const i = (y * S + x) * 4;
      data[i] = Math.max(0, Math.min(255, (dx * 0.12 + 0.5) * 255));
      data[i + 1] = Math.max(0, Math.min(255, (dy * 0.12 + 0.5) * 255));
      data[i + 3] = 255;
    }
  }
  waves = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  waves.wrapS = waves.wrapT = THREE.RepeatWrapping;
  waves.generateMipmaps = true;
  waves.minFilter = THREE.LinearMipmapLinearFilter;
  waves.magFilter = THREE.LinearFilter;
  waves.anisotropy = 8;
  waves.needsUpdate = true;
  return waves;
}

const WORLD_VERT = (shader: { vertexShader: string }) => {
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", "#include <common>\nvarying vec3 vWPos;")
    .replace("#include <project_vertex>", "#include <project_vertex>\nvWPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;");
};

/** Water colours by body: the green-brown Pasig and esteros, the greener lake, the silty grey-brown bay (measured in drone photos). */
export type WaterKind = "sea" | "lake" | "river";
const WATER: Record<WaterKind, { deep: string; murk: string; chop: number; mirror: number }> = {
  sea: { deep: "#3b443f", murk: "#5b5a4c", chop: 0.45, mirror: 0.8 },
  lake: { deep: "#4a6457", murk: "#6d7d66", chop: 0.7, mirror: 0.75 },
  river: { deep: "#4a4f38", murk: "#6b684a", chop: 0.4, mirror: 0.62 },
};

/** Turns a standard material into moving water: ripples, the sky mirrored in it, sun glitter and murk. */
export function makeWater(m: THREE.MeshStandardMaterial, kind: WaterKind) {
  if (m.userData.water) return;
  m.userData.water = true;
  const w = WATER[kind];
  m.color.set("#ffffff");
  m.map = null;
  m.roughness = 0.6; // the mirror is added below; this only lights the water's own colour
  m.metalness = 0;
  m.envMapIntensity = 0;
  const own = {
    uDeep: { value: new THREE.Color(w.deep) },
    uMurk: { value: new THREE.Color(w.murk) },
    uChop: { value: w.chop },
    uMirror: { value: w.mirror },
    uWaves: { value: wavesTexture() },
  };
  m.onBeforeCompile = (shader) => {
    withAtmosphere(shader.uniforms);
    Object.assign(shader.uniforms, own);
    WORLD_VERT(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec3 vWPos;
        ${SKY_UNIFORMS_GLSL}
        uniform vec3 uDeep;
        uniform vec3 uMurk;
        uniform float uChop;
        uniform float uMirror;
        uniform sampler2D uWaves;`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        float murk = texture2D( uNoise, vWPos.xz / 1100.0 ).r * 0.6 + texture2D( uNoise, vWPos.xz / 190.0 + uTime * 0.0006 ).r * 0.4;
        // from high up those tiles would repeat across the bay: broad, crossed currents take their place
        float wide = texture2D( uNoise, mat2( 0.83, 0.56, - 0.56, 0.83 ) * vWPos.xz / 31000.0 ).r * 0.6 + texture2D( uNoise, mat2( 0.42, - 0.91, 0.91, 0.42 ) * vWPos.xz / 13000.0 ).r * 0.4;
        float high = smoothstep( 2500.0, 9000.0, length( vViewPosition ) );
        murk = mix( murk, wide, high );
        diffuseColor.rgb = mix( uDeep, uMurk, smoothstep( 0.25, 0.8, murk ) );`,
      )
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
        // three layers, turned against each other so that no layer's tile shows
        vec2 w1 = mat2( 0.83, 0.56, - 0.56, 0.83 ) * vWPos.xz;
        vec2 w2 = mat2( 0.42, - 0.91, 0.91, 0.42 ) * vWPos.xz;
        float ripple = 1.0 - smoothstep( 120.0, 700.0, length( vViewPosition ) );
        vec2 wv = ( texture2D( uWaves, vWPos.xz / 61.0 + uTime * vec2( 0.011, 0.007 ) ).xy - 0.5 ) * 0.7
                + ( texture2D( uWaves, w1 / 13.0 + uTime * vec2( -0.03, 0.022 ) ).xy - 0.5 ) * 0.6 * ripple
                + ( texture2D( uWaves, w2 / 290.0 + uTime * vec2( 0.003, 0.002 ) ).xy - 0.5 ) * 0.6;
        // patches of ruffled and calm water
        wv *= uChop * mix( mix( 0.45, 1.25, texture2D( uNoise, vWPos.xz / 640.0 - uTime * 0.0012 ).r ), 0.5, high );
        vec3 waterN = normalize( vec3( wv.x * 0.24, 1.0, wv.y * 0.24 ) );
        normal = normalize( ( viewMatrix * vec4( waterN, 0.0 ) ).xyz );`,
      )
      .replace(
        "#include <opaque_fragment>",
        `vec3 waterV = normalize( cameraPosition - vWPos );
        vec3 waterR = reflect( - waterV, waterN );
        waterR.y = abs( waterR.y ) + 0.02;
        waterR = normalize( waterR );
        float waterF = 0.03 + 0.97 * pow( 1.0 - max( dot( waterN, waterV ), 0.0 ), 4.2 );
        vec3 mirrored = skyGradient( waterR );
        mirrored = mix( mirrored, vec3( dot( mirrored, vec3( 0.2126, 0.7152, 0.0722 ) ) ), 0.45 ); // silt takes the blue out
        mirrored += vec3( 1.0, 0.62, 0.3 ) * uNight * pow( 1.0 - waterR.y, 9.0 ) * 0.16; // the lit city along the shore
        float glint = max( dot( waterR, uSunDir ), 0.0 );
        mirrored += uSunCol * ( pow( glint, 900.0 ) * 14.0 + pow( glint, 90.0 ) * 0.5 ) * ( 1.0 - uNight * 0.7 );
        outgoingLight = mix( outgoingLight, mirrored, waterF * uMirror );
        #include <opaque_fragment>`,
      );
  };
  m.customProgramCacheKey = () => "water";
  m.needsUpdate = true;
}

/**
 * Wear for streets and concrete. `lanes` > 0 adds the darker or polished wheel tracks and the oil line
 * of each lane (the road's texture runs 0-1 across it), and repair patches; everything gets broad
 * stains and fine grain, so no surface repeats its texture tile by tile.
 * `road`: how even the surface is, 0 (soil) to 1 (a street).
 */
export function wear(m: THREE.MeshStandardMaterial, { lanes = 0, asphalt = false, road = 0, painted = false, strength = 1 }: { lanes?: number; asphalt?: boolean; road?: number; painted?: boolean; strength?: number }) {
  if (m.userData.worn) return;
  m.userData.worn = true;
  const own = { uLanes: { value: lanes }, uAsphalt: { value: asphalt ? 1 : 0 }, uRoad: { value: road }, uWear: { value: strength }, uPainted: { value: painted ? 1 : 0 } };
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uNoise = atmosphere.uNoise;
    shader.uniforms.uNight = atmosphere.uNight;
    Object.assign(shader.uniforms, own);
    WORLD_VERT(shader);
    // height over the street, kept from before the model was laid on the hills (ground.ts)
    shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nattribute float above;\nvarying float vAbove;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvAbove = above;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vAbove;\nvarying vec3 vWPos;\nuniform sampler2D uNoise;\nuniform float uLanes;\nuniform float uAsphalt;\nuniform float uRoad;\nuniform float uWear;\nuniform float uPainted;\nuniform float uNight;" + LAMP_LIGHT_GLSL)
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        float stains = texture2D( uNoise, vWPos.xz / 95.0 ).r;
        float grain = texture2D( uNoise, vWPos.xz / 13.0 ).g;
        float worn = mix( 0.8, 1.16, stains ) * mix( 0.88, 1.12, grain );
        // a street is evener than paving: in the photos its grey hardly changes from one side to the other
        worn = mix( worn, mix( 0.97, 1.16, stains ) * mix( 0.96, 1.04, grain ), uRoad );
        // seen from the pavement: gravel, cracks and tufts, which the textures are too coarse to hold
        float near_ = smoothstep( 90.0, 12.0, length( vViewPosition ) );
        float pebbles = texture2D( uNoise, mat2( 0.83, 0.56, - 0.56, 0.83 ) * vWPos.xz / 3.1 ).g;
        float grit = texture2D( uNoise, vWPos.xz / 0.9 ).g;
        worn *= mix( 1.0, mix( 0.7, 1.26, pebbles ) * mix( 0.78, 1.2, grit ), near_ * mix( 1.0, 0.2, uRoad ) );
        float crack = 1.0 - smoothstep( 0.0, 0.035, abs( texture2D( uNoise, vWPos.xz / 17.0 ).r - 0.52 ) );
        worn *= 1.0 - crack * smoothstep( 0.45, 0.7, stains ) * 0.32 * smoothstep( 160.0, 25.0, length( vViewPosition ) );
        float wearRough = 0.0;
        #ifdef USE_MAP
        if ( uLanes > 0.5 ) {
          float lane = vMapUv.x * uLanes;
          float f = fract( lane );
          float track = exp( - pow( ( f - 0.24 ) * 9.0, 2.0 ) ) + exp( - pow( ( f - 0.76 ) * 9.0, 2.0 ) );
          float oil = exp( - pow( ( f - 0.5 ) * 8.0, 2.0 ) );
          float along = texture2D( uNoise, vec2( floor( lane ) * 0.37, vMapUv.y * 0.4 ) ).r;
          worn *= 1.0 + track * mix( - 0.12, 0.1, uAsphalt ) * mix( 0.5, 1.2, along ) - oil * 0.12 * along;
          wearRough = - track * 0.14;
          // square repair patches: fresh and darker on asphalt, paler on concrete
          vec2 cell = vec2( floor( lane ), floor( vMapUv.y * 3.0 + floor( lane ) * 0.37 ) );
          float h = fract( sin( dot( cell + floor( vWPos.xz / 160.0 ), vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );
          vec2 q = vec2( f, fract( vMapUv.y * 3.0 + floor( lane ) * 0.37 ) );
          float patchy = step( 0.9, h ) * step( 0.1, q.x ) * step( q.x, 0.9 ) * step( 0.15, q.y ) * step( q.y, 0.4 + h * 0.4 );
          worn *= 1.0 + patchy * mix( 0.1, - 0.2, uAsphalt );
        }
        #endif
        // kerb paint is mostly gone: tyres, sun and shoes leave the concrete with some colour in it
        float left = smoothstep( 0.3, 0.75, texture2D( uNoise, vWPos.xz / 23.0 ).r * 0.65 + texture2D( uNoise, vWPos.xz / 2.3 ).g * 0.35 );
        diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.36, 0.35, 0.325 ), uPainted * ( 0.62 - 0.5 * left ) );
        diffuseColor.rgb *= mix( 1.0, worn, uWear );`,
      )
      // after dark: pools of warm light under the street lamps (one every 32 m along a road), a dim glow beside it
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        float lamps = 0.6;
        #ifdef USE_MAP
        if ( uLanes > 0.5 ) {
          float m = ( fract( vMapUv.y * 0.75 ) - 0.5 ) * 32.0;
          lamps = 1.0 + 3.2 * exp( - m * m / 60.0 );
        }
        #endif
        totalEmissiveRadiance += diffuseColor.rgb * lampSeen( lampLight( vWPos.xz, uNoise ), length( vViewPosition ) ) * lamps * uNight * step( -0.001, vAbove ) * ( 1.0 - smoothstep( 14.0, 22.0, vAbove ) );`,
      )
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = clamp( roughnessFactor + wearRough - stains * 0.08, 0.3, 1.0 );");
  };
  m.customProgramCacheKey = () => "wear";
  m.needsUpdate = true;
}

/** Lanes painted on a road, from the Blender script's material name (road_asphalt_3o → 3). */
export function lanesOf(name: string): number {
  const n = /_(\d)[ot]e?$/.exec(name);
  return n ? Number(n[1]) : 2;
}
