import * as THREE from "three";
import { atmosphere, LAMP_LIGHT_GLSL } from "./atmosphere";
import { mirrorNeighbours } from "./mirrorGlass";
import { ROOF_COLOUR_GLSL } from "./roofColours";

/**
 * Facade and roof materials. Thousands of buildings share a few dozen textures, so what makes each one its own is
 * drawn here: its tone, its rain stains, which rooms have their blinds down or their lights on, the shops at its
 * foot and the paint on its roof. Every building carries a random number for that in the `wall` attribute, next to
 * the height over the street in decimetres (written by DistrictModel.tsx).
 */

const WALL_VERT = (shader: { vertexShader: string }) => {
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", "#include <common>\nattribute vec2 wall;\nvarying float vUp;\nflat varying float vOwn;\nvarying vec3 vCellPos;")
    .replace("#include <begin_vertex>", "#include <begin_vertex>\nvUp = wall.x * 0.1;\nvOwn = wall.y / 32767.0;")
    // A point just inside the wall, so that what is looked up by place does not flicker on a cell boundary.
    .replace(
      "#include <project_vertex>",
      `#include <project_vertex>
      vCellPos = (modelMatrix * vec4(transformed, 1.0)).xyz - normalize(mat3(modelMatrix) * objectNormal) * 0.6;`,
    );
};

const WALL_COMMON = `#include <common>
varying float vUp;
flat varying float vOwn;
varying vec3 vCellPos;
uniform float uNight;
uniform sampler2D uNoise;
uniform float uKnown;
${LAMP_LIGHT_GLSL}
float cellHash( vec3 p ) {
  p = fract( p * vec3( 0.1031, 0.1030, 0.0973 ) );
  p += dot( p, p.yxz + 33.33 );
  return fract( ( p.x + p.y ) * p.z );
}
// a building's own dice
float own( float n ) { return fract( vOwn * ( 17.31 + n * 41.17 ) + n * 0.137 ); }
/**
 * The room behind a shop window: 5.2 m wide, lit from the ceiling, with shelves or bare walls and a counter.
 * from: where the look enters (across, up, in; m); into: its direction in the same axes; away: the camera's distance.
 */
vec3 shopRoom( vec3 from, vec3 into, float d, float away ) {
  float deep = mix( 3.5, 8.0, fract( d * 29.0 ) );
  vec3 side = vec3( into.x > 0.0 ? 5.2 : 0.0, into.y > 0.0 ? 3.55 : 0.0, deep );
  vec3 reach = ( side - from ) / ( into + vec3( into.x > 0.0 ? 1e-4 : - 1e-4, into.y > 0.0 ? 1e-4 : - 1e-4, 0.0 ) );
  float t = min( reach.x, min( reach.y, reach.z ) );
  vec3 at = from + into * t;
  vec3 light = mix( vec3( 1.0, 0.8, 0.55 ), vec3( 0.9, 0.96, 1.0 ), step( 0.45, fract( d * 7.0 ) ) );
  vec3 paint = mix( vec3( 0.52, 0.49, 0.43 ), 0.18 + 0.4 * vec3( fract( d * 11.0 ), fract( d * 17.0 ), fract( d * 23.0 ) ), 0.45 );
  bool stocked = fract( d * 13.0 ) > 0.45;
  float fine = smoothstep( 95.0, 28.0, away );
  vec3 seen;
  if ( t == reach.y ) {
    float tubes = step( abs( fract( at.x / 2.6 ) - 0.5 ), 0.05 ) * step( abs( fract( at.z / 1.9 ) - 0.5 ), 0.33 );
    float tiles = mix( 1.0, step( 0.03, fract( at.x / 0.6 ) ) * step( 0.03, fract( at.z / 0.6 ) ), 0.25 * fine );
    seen = into.y > 0.0 ? vec3( 0.42 ) + 2.6 * tubes : mix( vec3( 0.34, 0.33, 0.31 ), paint, 0.3 ) * tiles * 0.8;
  } else {
    vec2 on = t == reach.z ? at.xy : vec2( at.z + 9.0, at.y );
    seen = paint * ( 1.0 - 0.45 * step( on.y, 0.14 ) );
    if ( stocked && on.y < 2.35 ) {
      // shelves: a few packs of a kind side by side, gaps, the board's edge below them
      float shelf = floor( on.y / 0.39 );
      float kind = cellHash( vec3( floor( on.x / 0.52 ), shelf, floor( d * 977.0 ) ) );
      float wide = mix( 0.07, 0.17, fract( kind * 5.0 ) );
      float up = fract( on.y / 0.39 );
      float pack = cellHash( vec3( floor( on.x / wide ), shelf, 5.0 ) );
      float there = step( 0.09, up ) * step( up, 0.42 + 0.45 * fract( kind * 9.0 ) - 0.08 * pack ) * step( 0.1, pack ) * step( 0.08, fract( on.x / wide ) );
      vec3 label = mix( vec3( 0.5 ), vec3( fract( kind * 3.1 ), fract( kind * 5.3 ), fract( kind * 9.7 ) ), 0.75 ) * ( 0.65 + 0.35 * step( 0.4, fract( up * 2.6 + kind ) ) );
      vec3 rack = mix( vec3( 0.05 ), label, there );
      rack = mix( rack, vec3( 0.4 ), step( up, 0.06 ) );
      seen = mix( vec3( 0.2 ), rack, fine );
    } else if ( ! stocked && t == reach.z && abs( on.x - 1.1 - 3.0 * fract( d * 41.0 ) ) < 0.75 && abs( on.y - 1.75 ) < 0.45 ) {
      seen = mix( paint, vec3( fract( d * 53.0 ), fract( d * 59.0 ), fract( d * 61.0 ) ), 0.7 ) * 0.7; // a picture or menu
    }
  }
  // the counter or a low rack across the room
  float c = deep * mix( 0.35, 0.7, fract( d * 37.0 ) ) / into.z;
  vec3 desk = from + into * c;
  if ( c < t && desk.y < 1.02 && abs( desk.x - 2.6 ) < 1.5 ) {
    seen = mix( vec3( 0.23, 0.14, 0.08 ), vec3( 0.5 ), step( 0.5, fract( d * 47.0 ) ) ) * ( desk.y > 0.95 ? 1.4 : 0.75 );
    at = desk;
  }
  return seen * light * mix( 0.6, 1.15, at.y / 3.55 ) * ( 1.0 - 0.3 * at.z / deep );
}
/** Tone, dust and rain streaks of a wall. Looks read from a photo (uKnown) keep their own colour. */
vec3 weathered( vec3 paint, vec3 n ) {
  float along = dot( vCellPos.xz, normalize( vec2( - n.z, n.x ) + 1e-5 ) );
  float streaks = texture2D( uNoise, vec2( along / 12.0 + vOwn * 7.0, vUp / 210.0 ) ).g;
  float clouds = texture2D( uNoise, vec2( along / 85.0, vUp / 60.0 ) + vOwn * 3.0 ).r;
  float age = mix( 0.2, 1.0, own( 1.0 ) );
  float dirt = smoothstep( 0.4, 0.85, streaks ) * 0.17 + smoothstep( 0.35, 0.9, clouds ) * 0.14;
  dirt += ( 1.0 - smoothstep( 0.0, 3.5, vUp ) ) * 0.12; // splashes from the street
  paint *= 1.0 - dirt * age;
  vec3 tone = mix( vec3( 0.93, 0.965, 1.0 ), vec3( 1.03, 0.985, 0.9 ), own( 2.0 ) ) * mix( 0.72, 1.04, own( 3.0 ) );
  return paint * mix( tone, vec3( 0.97 ), uKnown );
}`;

/** After dark the lamps and shop fronts light the first floors, fading out some ten storeys up. */
const STREET_GLOW = `
totalEmissiveRadiance += diffuseColor.rgb * lampSeen( lampLight( vCellPos.xz, uNoise ), length( vViewPosition ) ) * uNight * ( exp( - vUp / 13.0 ) * 0.75 + exp( - vUp / 3.5 ) * 1.2 ) * mix( 0.45, 1.3, texture2D( uNoise, vCellPos.xz / 310.0 ).r );`;

const WORLD_NORMAL = "vec3 wallN = inverseTransformDirection( normalize( vNormal ), viewMatrix ) * ( gl_FrontFacing ? 1.0 : - 1.0 );";

function shared(shader: THREE.WebGLProgramParametersWithUniforms, m: THREE.Material) {
  shader.uniforms.uNight = atmosphere.uNight;
  shader.uniforms.uNoise = atmosphere.uNoise;
  // styles read from a photo are named facade_office_s12, facade_condo_s7, facade_mirror_s3; guessed ones _g4 (build_district.py); an x at the end: rebuilt from photos only (checked.py)
  shader.uniforms.uKnown = { value: /_s\d+x?$/.test(m.name) ? 0.75 : 0 };
  WALL_VERT(shader);
}

/** Rooms across one repeat of a facade texture, and storeys up it, by the script's material name. */
function roomsOf(name: string): [number, number] {
  if (name.startsWith("facade_house")) return [1, 1];
  if (name.startsWith("facade_shop")) return [2, 1];
  return /^facade_condo_\d/.test(name) ? [2, 2] : /^facade_office_\d/.test(name) ? [2, 2] : [4, 2];
}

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
  const small = m.name.startsWith("facade_house") || m.name.startsWith("facade_shop");
  const own = {
    // offices leave whole floors on for the cleaners; homes light up here and there
    uOffice: { value: m.name.startsWith("facade_office") || m.name.startsWith("facade_mirror") ? 1 : 0 },
    uMirror: { value: mirror },
    uRooms: { value: new THREE.Vector2(...roomsOf(m.name)) },
    uShops: { value: small || m.name.startsWith("facade_mirror") || m.name.endsWith("x") ? 0 : 1 },
  };
  m.onBeforeCompile = (shader) => {
    shared(shader, m);
    Object.assign(shader.uniforms, own);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `${WALL_COMMON}\nuniform float uOffice;\nuniform vec2 uRooms;\nuniform float uShops;`)
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        ${WORLD_NORMAL}
        float glassLum = dot( diffuseColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
        // office glass is often drawn in a lighter, tinted blue or green: that is glass too, not paint
        float glassMask = 1.0 - smoothstep( mix( 0.04, 0.34, uOffice ), mix( 0.14, 0.5, uOffice ), glassLum );
        // one cell per room: across the wall as the texture runs, up it storey by storey
        vec2 roomAt = vec2( vMapUv.x, 1.0 - vMapUv.y ) * uRooms;
        vec3 room = vec3( floor( roomAt ), floor( vOwn * 977.0 ) );
        vec2 inRoom = fract( roomAt );
        float cell = cellHash( room );
        float close = smoothstep( 1400.0, 500.0, length( vViewPosition ) );

        // the ground floor of anything but a house: shops and lobbies between piers, a sign board above them
        float along = dot( vCellPos.xz, normalize( vec2( - wallN.z, wallN.x ) + 1e-5 ) );
        float shop = uShops * step( vUp, 4.6 ) * step( abs( wallN.y ), 0.5 ) * step( 0.0, vUp );
        float bay = along / 5.2;
        float bayDice = cellHash( vec3( floor( bay ), floor( vOwn * 977.0 ), 3.0 ) );
        vec2 inBay = vec2( fract( bay ), vUp / 4.6 );
        float shopGlass = shop * step( 0.07, inBay.x ) * step( inBay.x, 0.93 ) * step( 0.05, inBay.y ) * step( inBay.y, 0.76 );
        float shutter = shopGlass * step( 0.78, bayDice );
        shopGlass -= shutter;
        if ( shop > 0.5 ) {
          vec3 stone = mix( vec3( 0.19, 0.185, 0.18 ), vec3( 0.5, 0.48, 0.45 ), own( 4.0 ) );
          vec3 frames = step( 0.03, abs( fract( bay * 3.0 ) - 0.5 ) ) * vec3( 0.022, 0.026, 0.03 ) + step( abs( fract( bay * 3.0 ) - 0.5 ), 0.03 ) * vec3( 0.12 );
          diffuseColor.rgb = mix( mix( stone, vec3( 0.34 ) * ( 0.85 + 0.15 * step( 0.5, fract( vUp * 7.0 ) ) ), shutter ), frames, shopGlass );
          glassMask = shopGlass;
        }

        // behind the glass: blinds and curtains, some down, most half way, no two rooms alike
        float dice = fract( cell * 31.7 );
        float drop = 1.0 - fract( cell * 113.0 ) * 0.9;
        float blind = step( dice, mix( 0.42, 0.24, uOffice ) ) * step( drop, inRoom.y ) * ( 1.0 - shop );
        vec3 cloth = mix( vec3( 0.36, 0.35, 0.32 ), vec3( 0.2, 0.19, 0.18 ), fract( cell * 71.0 ) );
        vec3 glassTint = mix( vec3( glassLum ), diffuseColor.rgb, 0.55 ) * mix( 0.62, 0.5, uOffice ) * mix( 1.0, mix( 0.75, 1.25, fract( cell * 13.9 ) ), close );
        glassTint = mix( glassTint, cloth, blind * mix( 0.5, 0.3, uOffice ) * mix( 0.4, 1.0, close ) );
        diffuseColor.rgb = mix( weathered( diffuseColor.rgb, wallN ), glassTint, glassMask * ( 1.0 - shop ) );`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        // only some rooms have their lights on: a few busy floors, single rooms elsewhere, no two alike
        float busy = cellHash( vec3( floor( room.x / 7.0 ), room.y, room.z + 5.0 ) );
        float share = mix( mix( 0.1, 0.34, busy ), 0.08 + 0.75 * pow( busy, 5.0 ), uOffice ) * mix( 0.55, 1.45, own( 5.0 ) );
        share *= mix( 1.0, 1.7, smoothstep( 0.8, 1.0, uNight ) ); // more of them as the evening gets darker
        float on = step( 1.0 - share, cell );
        // the ceiling lights show at the top of the window; in offices the desks below stay dark
        float lamp = mix( mix( 0.5, 1.2, inRoom.y ), mix( 0.07, 1.3, smoothstep( 0.42, 0.62, inRoom.y ) ), uOffice );
        totalEmissiveRadiance *= on * mix( 0.2, 1.15, pow( fract( cell * 57.3 ), 1.8 ) ) * lamp * mix( 1.0, 0.6, blind );
        float tone = fract( cell * 91.7 );
        totalEmissiveRadiance *= tone < mix( 0.55, 0.3, uOffice ) ? vec3( 1.0, 0.78, 0.5 ) : tone < 0.72 ? vec3( 1.0, 0.95, 0.84 ) : vec3( 0.72, 0.95, 1.0 );
        ${STREET_GLOW}
        if ( shop > 0.5 ) {
          // shops stay lit into the evening; behind the glass there is a room, seen from wherever one stands
          vec3 ray = normalize( vCellPos - cameraPosition );
          vec3 into = vec3( dot( ray.xz, normalize( vec2( - wallN.z, wallN.x ) + 1e-5 ) ), ray.y, max( 0.03, - dot( ray, wallN ) ) );
          vec3 back = shopRoom( vec3( inBay.x * 5.2, vUp, 0.0 ), into, bayDice, length( vViewPosition ) );
          float bars = step( 0.018, abs( fract( bay * 3.0 ) - 0.5 ) ) * step( 0.03, abs( vUp - 2.45 ) );
          totalEmissiveRadiance = totalEmissiveRadiance * ( 1.0 - shopGlass ) + shopGlass * bars * back * mix( 0.16, 0.85, uNight ) * step( 0.18, fract( bayDice * 19.0 ) );
        }`,
      )
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = mix( roughnessFactor, 0.05, glassMask );")
      // the sky in the glass: stronger reflections than the soft ambient light the rest of the city gets
      .replace(
        "#include <lights_fragment_maps>",
        `#include <lights_fragment_maps>
        #if defined( RE_IndirectSpecular )
          radiance *= mix( 1.0, 1.7, glassMask );
        #endif`,
      );
    mirrorNeighbours(shader);
  };
  m.customProgramCacheKey = () => "facade-glass";
  m.needsUpdate = true;
}

/** Plain parts of a facade (slab edges, mullions, painted panels): the building's own tone, rain and street light. */
export function plainFacade(m: THREE.MeshStandardMaterial) {
  if (m.userData.glass) return;
  m.userData.glass = true;
  m.onBeforeCompile = (shader) => {
    shared(shader, m);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", WALL_COMMON)
      .replace("#include <color_fragment>", `#include <color_fragment>\n${WORLD_NORMAL}\ndiffuseColor.rgb = weathered( diffuseColor.rgb, wallN );`)
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>\n${STREET_GLOW}`);
  };
  m.customProgramCacheKey = () => "facade-plain";
  m.needsUpdate = true;
}

/**
 * Roofs. Bare concrete is what the script draws where no photo shows the roof; about half of the lower ones are
 * painted or sheeted, which is what makes the city from the air: those, and all metal roofs without a measured colour,
 * take one from the photos' mix (roofColours.ts). Everything gets rain marks, and metal roofs their ribs and rust.
 */
export function wornRoof(m: THREE.MeshStandardMaterial) {
  if (m.userData.glass) return;
  m.userData.glass = true;
  const own = { uPainted: { value: m.name === "roof_concrete" ? 1 : 0 }, uMetal: { value: m.name === "roof_metal" ? 1 : 0 } };
  m.onBeforeCompile = (shader) => {
    shared(shader, m);
    Object.assign(shader.uniforms, own);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `${WALL_COMMON}\nuniform float uPainted;\nuniform float uMetal;\n${ROOF_COLOUR_GLSL}`)
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        ${WORLD_NORMAL}
        float pick = own( 6.0 );
        float bare = dot( diffuseColor.rgb, vec3( 0.3333 ) );
        float level = texture2D( uNoise, vCellPos.xz / 47.0 + vOwn ).r;
        float fine = texture2D( uNoise, vCellPos.xz / 8.0 + vOwn ).g;
        if ( uPainted > 0.5 && vUp < 60.0 ) {
          vec3 coat = pick < 0.5 ? roofColour( pick * 2.0 ) : vec3( 0.0 );
          float worn = smoothstep( 0.62, 0.85, fine * 0.5 + level * 0.6 );
          if ( coat.r + coat.g + coat.b > 0.0 ) diffuseColor.rgb = mix( coat * ( 0.6 + bare ), diffuseColor.rgb, worn * 0.7 );
        }
        if ( uMetal > 0.5 ) diffuseColor.rgb = roofColour( pick );
        diffuseColor.rgb *= mix( 0.7, 1.1, own( 7.0 ) ) * mix( 1.12, 0.62, smoothstep( 0.3, 0.8, level ) * 0.75 ) * mix( 1.08, 0.86, fine );
        if ( uMetal > 0.5 ) {
          // sheets with a rib every half metre, running down the slope, rust from the fixings
          vec2 down = length( wallN.xz ) > 0.05 ? normalize( vec2( - wallN.z, wallN.x ) ) : vec2( 1.0, 0.0 );
          float rib = dot( vCellPos.xz, down ) / 0.5;
          float ribs = smoothstep( 160.0, 30.0, length( vViewPosition ) );
          diffuseColor.rgb *= 1.0 - ribs * 0.35 * smoothstep( 0.3, 0.5, abs( fract( rib ) - 0.5 ) );
          float sheet = cellHash( vec3( floor( rib / 2.0 ), floor( vOwn * 977.0 ), 9.0 ) );
          diffuseColor.rgb *= mix( 0.84, 1.1, sheet );
          diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.2, 0.085, 0.04 ), smoothstep( 0.62, 0.9, fine ) * 0.6 * own( 8.0 ) );
        }`,
      )
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * lampSeen( lampLight( vCellPos.xz, uNoise ), length( vViewPosition ) ) * uNight * exp( - vUp / 9.0 ) * 0.35;`);
  };
  m.customProgramCacheKey = () => "roof-worn";
  m.needsUpdate = true;
}
