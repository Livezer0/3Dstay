import * as THREE from "three";

/**
 * What the low roofs of Metro Manila look like from the air: colour and share, measured in eight drone photos by
 * Patrickroque01 (Taguig, Makati, Manila, San Juan and Quezon City; docs/photo-credits.csv). Mostly greys, then dark
 * green and maroon sheets, some white, a little blue and tan.
 */
const MEASURED: [string, number][] = [
  ["#d6d7d3", 0.09],
  ["#b9bcc0", 0.13],
  ["#8f959b", 0.12],
  ["#626567", 0.12],
  ["#3b444a", 0.1],
  ["#3e5755", 0.13],
  ["#5f7c78", 0.06],
  ["#78464a", 0.11],
  ["#9c5f5c", 0.05],
  ["#574844", 0.03],
  ["#4b6c91", 0.03],
  ["#b0a493", 0.03],
];
const total = MEASURED.reduce((sum, [, share]) => sum + share, 0);
let run = 0;
const LIST = MEASURED.map(([hex, share]) => ({ color: new THREE.Color(hex), upTo: (run += share / total) }));

/** A roof colour for a number from 0 to 1, as often as it is found in the photos. */
export function roofColour(pick: number): THREE.Color {
  return (LIST.find((r) => pick < r.upTo) ?? LIST[LIST.length - 1]).color;
}

/** The same in a shader: vec3 roofColour( float pick ). */
export const ROOF_COLOUR_GLSL = `vec3 roofColour( float pick ) {
${LIST.slice(0, -1)
  .map(({ color: c, upTo }) => `  if ( pick < ${upTo.toFixed(4)} ) return vec3( ${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)} );`)
  .join("\n")}
  return vec3( ${LIST[LIST.length - 1].color.toArray().map((v) => v.toFixed(4)).join(", ")} );
}`;
