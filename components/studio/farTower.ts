import * as THREE from "three";
import { atmosphere } from "./atmosphere";

/**
 * Walls of the towers that stand outside the open district. They are plain blocks, so the shader gives each
 * one a facade of its own kind (balcony bands, single windows, window ribbons or a glass wall), picked by
 * the building's random number. From far away the pattern melts into its average, without shimmer.
 * The geometry needs `uv` in metres (along the wall, height over the street) and `own` (0-1 per building).
 */
export function farFacade(m: THREE.MeshStandardMaterial, glass: boolean): THREE.MeshStandardMaterial {
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uNight = atmosphere.uNight;
    sh.uniforms.uNoise = atmosphere.uNoise;
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float own;\nflat varying float vOwn;\nvarying vec2 vWall;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvOwn = own;\nvWall = uv;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", `#include <common>\nflat varying float vOwn;\nvarying vec2 vWall;\nuniform float uNight;\nuniform sampler2D uNoise;\n${FACADE_GLSL}`)
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        // rain leaves streaks under the slabs and one painted stretch is never quite like the next
        float stain = mix( 0.8, 1.06, texture2D( uNoise, vec2( vWall.x / 34.0 + vOwn * 9.0, vWall.y / 190.0 ) ).g );
        // the lift shaft and the stairs: a strip without windows, set back a little
        float bay = farBand( vWall.x / 22.0 + vOwn * 3.0, fwidth( vWall.x ) / 22.0, 0.0, 0.13 ) * step( 0.35, fract( vOwn * 17.9 ) );
        stain *= 1.0 - 0.2 * bay;
        float pane = farPanes( vWall, vOwn, ${glass ? "1.0" : "0.0"} ) * ( 1.0 - bay * ${glass ? "0.0" : "0.85"} );
        vec3 paneCol = mix( vec3( 0.075, 0.1, 0.125 ), vec3( 0.13, 0.15, 0.155 ), fract( vOwn * 23.7 ) );
        // a glass pane mirrors the sky, the more so the flatter one looks at it
        paneCol += vec3( 0.045, 0.06, 0.075 );
        // some rooms have their curtains closed
        vec2 room = floor( vWall / vec2( 4.0, 3.2 ) );
        float near_ = 1.0 - smoothstep( 1.0, 3.0, max( fwidth( vWall.x ), fwidth( vWall.y ) ) );
        paneCol *= mix( 1.15, 0.6 + 1.5 * pow( farHash( room + vOwn * 91.0 ), 2.0 ), near_ );
        diffuseColor.rgb = mix( diffuseColor.rgb * stain * mix( 1.0, 0.5, uNight ) * mix( 0.78, 1.0, smoothstep( 0.0, 26.0, vWall.y ) ), paneCol, pane );`,
      )
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = mix( 0.85, 0.24, pane );")
      .replace("#include <metalnessmap_fragment>", "#include <metalnessmap_fragment>\nmetalnessFactor = pane * 0.45;")
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        float busy = mix( 0.18, 1.0, pow( fract( vOwn * 7.31 ), 2.0 ) );
        // far away a lit spot stands for a few rooms together, so it stays about two pixels wide
        float px = max( fwidth( vWall.x ), fwidth( vWall.y ) );
        vec2 lit = floor( vWall / ( vec2( 4.0, 3.2 ) * exp2( ceil( log2( max( px / 2.6, 1.0 ) ) ) ) ) );
        float on = farHash( lit + vOwn * 37.0 );
        vec3 lamp = mix( vec3( 1.0, 0.72, 0.42 ), vec3( 0.92, 0.95, 1.0 ), step( 0.6, fract( on * 17.3 + vOwn ) ) );
        totalEmissiveRadiance *= lamp * mix( 0.7, pane, near_ ) * busy * step( 0.7, on ) * mix( 0.62, 1.1, near_ );`,
      );
  };
  m.customProgramCacheKey = () => (glass ? "far-facade-glass" : "far-facade");
  return m;
}

const FACADE_GLSL = /* glsl */ `
float farHash( vec2 p ) {
  vec3 q = fract( vec3( p.xyx ) * 0.1031 );
  q += dot( q, q.yzx + 33.33 );
  return fract( ( q.x + q.y ) * q.z );
}
// how much of a pixel, w wide at x, falls in the band lo-hi that repeats every metre step
float farBand( float x, float w, float lo, float hi ) {
  w = max( w, 1e-4 );
  float a = x - w * 0.5, b = x + w * 0.5;
  float ia = floor( a ) * ( hi - lo ) + clamp( fract( a ) - lo, 0.0, hi - lo );
  float ib = floor( b ) * ( hi - lo ) + clamp( fract( b ) - lo, 0.0, hi - lo );
  return ( ib - ia ) / w;
}
float farPanes( vec2 wall, float own, float glass ) {
  float kind = fract( own * 11.13 );
  vec2 step_ = vec2( mix( 2.8, 5.2, fract( own * 5.7 ) ), mix( 3.0, 3.7, fract( own * 3.3 ) ) );
  vec2 p = wall / step_, w = fwidth( p ) + 0.02;
  if ( glass > 0.5 ) return farBand( p.x * 2.0, w.x * 2.0, 0.04, 0.97 ) * farBand( p.y, w.y, 0.16, 1.0 ) * 0.96;
  if ( kind < 0.4 ) {
    // flats: every second bay is a balcony, dark behind its slab
    float balcony = farBand( p.x * 0.5, w.x * 0.5, 0.08, 0.5 );
    return mix( farBand( p.x, w.x, 0.28, 0.74 ) * farBand( p.y, w.y, 0.34, 0.78 ), farBand( p.y, w.y, 0.36, 0.95 ) * 0.92, balcony );
  }
  if ( kind < 0.72 ) return farBand( p.x, w.x, 0.2, 0.8 ) * farBand( p.y, w.y, 0.28, 0.8 );
  return farBand( p.y, w.y, 0.36, 0.86 ) * farBand( p.x, w.x, 0.05, 1.0 );
}`;

/** Wall paint of Metro Manila's condominiums and offices, for towers whose colour is not known. */
export const FAR_PAINT = ["#cfc9bd", "#b9b4aa", "#d8d5ce", "#a79f93", "#c2b39c", "#8f908f", "#b7a48c", "#9aa3a8", "#d2c3aa", "#7d7a76", "#c9cdce", "#a88a74"];

/** The same number between 0 and 1 for a building on every visit, from where it stands. */
export function ownOf(x: number, z: number): number {
  return Math.abs(Math.sin(x * 12.9898 + z * 78.233) * 43758.5453) % 1;
}
