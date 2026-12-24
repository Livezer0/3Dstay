import * as THREE from "three";
import { toCreasedNormals } from "three/examples/jsm/utils/BufferGeometryUtils.js";

export type Rgb = readonly [number, number, number];
type P3 = readonly [number, number, number];

/** Collects simple solids with a colour per corner (linear, multiplied by the instance's own) into one geometry. */
export class Shape {
  private readonly pos: number[] = [];
  private readonly col: number[] = [];
  private readonly extra: number[] = [];

  /** `tag`: a number per corner for the shader (a lamp, a leg); its meaning is the material's. */
  quad(a: P3, b: P3, c: P3, d: P3, k: Rgb, tag = 0): this {
    return this.tri(a, b, c, k, tag).tri(a, c, d, k, tag);
  }

  tri(a: P3, b: P3, c: P3, k: Rgb, tag = 0): this {
    for (const v of [a, b, c]) {
      this.pos.push(...v);
      this.col.push(...k);
      this.extra.push(tag);
    }
    return this;
  }

  /** A box from its lowest corner to its highest. */
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, side: Rgb, top: Rgb = side, tag = 0): this {
    return this.frustum([x0, x1, z0, z1], y0, [x0, x1, z0, z1], y1, side, top, tag);
  }

  /** A box whose top rectangle [x0, x1, z0, z1] differs from its foot. */
  frustum(foot: readonly [number, number, number, number], y0: number, head: readonly [number, number, number, number], y1: number, side: Rgb, top: Rgb = side, tag = 0): this {
    const [a0, a1, b0, b1] = foot, [c0, c1, d0, d1] = head;
    const B: P3[] = [[a0, y0, b0], [a1, y0, b0], [a1, y0, b1], [a0, y0, b1]];
    const T: P3[] = [[c0, y1, d0], [c1, y1, d0], [c1, y1, d1], [c0, y1, d1]];
    this.quad(B[3], B[2], T[2], T[3], side, tag).quad(B[1], B[0], T[0], T[1], side, tag);
    this.quad(B[2], B[1], T[1], T[2], side, tag).quad(B[0], B[3], T[3], T[0], side, tag);
    return this.quad(T[3], T[2], T[1], T[0], top, tag);
  }

  /** An upright cylinder or cone. */
  drum(x: number, z: number, y0: number, y1: number, r0: number, r1: number, side: Rgb, top: Rgb | null = side, n = 12, tag = 0): this {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2, b = ((i + 1) / n) * Math.PI * 2;
      const at = (t: number, r: number, y: number): P3 => [x + Math.cos(t) * r, y, z + Math.sin(t) * r];
      if (r1 > 0.001) this.quad(at(b, r0, y0), at(a, r0, y0), at(a, r1, y1), at(b, r1, y1), side, tag);
      else this.tri(at(b, r0, y0), at(a, r0, y0), at(a, 0, y1), side, tag);
      if (top && r1 > 0.001) this.tri([x, y1, z], at(b, r1, y1), at(a, r1, y1), top, tag);
    }
    return this;
  }

  /** A flat disc facing +z (a fan grille). */
  disc(x: number, y: number, z: number, r: number, k: Rgb, n = 10): this {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2, b = ((i + 1) / n) * Math.PI * 2;
      this.tri([x, y, z], [x + Math.cos(a) * r, y + Math.sin(a) * r, z], [x + Math.cos(b) * r, y + Math.sin(b) * r, z], k);
    }
    return this;
  }

  /** A smooth hull through cross-sections along z: each [z, half width, y0, y1], for limbs and car bodies. */
  hull(sections: readonly (readonly [number, number, number, number])[], k: Rgb, tag = 0): this {
    const ring = ([z, w, y0, y1]: readonly [number, number, number, number]): P3[] => {
      const c = 0.28, h = y1 - y0;
      return [[-w * (1 - c), y0, z], [w * (1 - c), y0, z], [w, y0 + h * c, z], [w, y1 - h * c, z], [w * (1 - c), y1, z], [-w * (1 - c), y1, z], [-w, y1 - h * c, z], [-w, y0 + h * c, z]];
    };
    const rings = sections.map(ring);
    for (let s = 0; s + 1 < rings.length; s++) {
      for (let i = 0; i < 8; i++) this.quad(rings[s][i], rings[s][(i + 1) % 8], rings[s + 1][(i + 1) % 8], rings[s + 1][i], k, tag);
    }
    const cap = (r: P3[], front: boolean) => {
      for (let i = 1; i + 1 < 8; i++) if (front) this.tri(r[0], r[i], r[i + 1], k, tag);
      else this.tri(r[0], r[i + 1], r[i], k, tag);
    };
    cap(rings[0], false);
    cap(rings[rings.length - 1], true);
    return this;
  }

  /** `tagName`: the attribute that carries the tags. `smooth`: edges flatter than this (radians) are rounded off. */
  build(tagName?: string, smooth = 0): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
    if (tagName) g.setAttribute(tagName, new THREE.Float32BufferAttribute(this.extra, 1));
    g.computeVertexNormals();
    return smooth > 0 ? toCreasedNormals(g, smooth) : g;
  }
}

/** Lets an instance's colour paint only the parts that a Shape left white (a car's body, a shirt), not glass, tyres or skin. */
export function paintWhiteParts(shader: { vertexShader: string }) {
  shader.vertexShader = shader.vertexShader.replace(
    "#include <color_vertex>",
    `#include <color_vertex>
    #if defined( USE_INSTANCING_COLOR ) && defined( USE_COLOR )
      vColor.rgb = color.rgb * mix( vec3( 1.0 ), instanceColor.rgb, step( 0.98, min( color.r, min( color.g, color.b ) ) ) );
    #endif`,
  );
}
