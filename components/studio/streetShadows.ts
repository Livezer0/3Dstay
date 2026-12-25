import * as THREE from "three";
import { atmosphere } from "./atmosphere";

/**
 * The shadows of what moves or stands about in the street. The city's own shadow picture is drawn once and covers
 * kilometres, far too coarse for a car: here each one lays a patch on the ground that works out its shadow from its
 * size and the sun, plus the darkness right under it. In the shade of a building only that darkness stays.
 */
export class StreetShadows {
  readonly mesh: THREE.InstancedMesh;
  private readonly size: THREE.InstancedBufferAttribute;
  private n = 0;

  constructor(private readonly max: number) {
    const plane = new THREE.PlaneGeometry(1, 1);
    plane.rotateX(-Math.PI / 2);
    this.size = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3);
    this.size.setUsage(THREE.DynamicDrawUsage);
    plane.setAttribute("size", this.size);
    this.mesh = new THREE.InstancedMesh(plane, shadowMaterial(), max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.raycast = () => {};
    this.mesh.count = 0;
  }

  begin() {
    this.n = 0;
  }

  /** At `m` (standing on the ground, scale 1): something `w` wide, `l` long and `h` high. */
  add(m: THREE.Matrix4, w: number, l: number, h: number) {
    if (this.n >= this.max) return;
    this.mesh.setMatrixAt(this.n, m);
    this.size.setXYZ(this.n++, w, l, h);
  }

  end() {
    this.mesh.count = this.n;
    this.mesh.visible = this.n > 0;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.size.needsUpdate = true;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.dispose();
    if (!Array.isArray(this.mesh.material)) this.mesh.material.dispose();
  }
}

function shadowMaterial(): THREE.ShadowMaterial {
  const m = new THREE.ShadowMaterial({ color: "#05070c", depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uSunDir: atmosphere.uSunDir, uNight: atmosphere.uNight });
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec3 size;\nuniform vec3 uSunDir;\nvarying vec2 vAt;\nvarying vec2 vHalf;\nvarying vec2 vSweep;")
      .replace(
        "#include <begin_vertex>",
        `vec3 transformed = vec3( 0.0 );
        {
          vec2 away = - uSunDir.xz / max( uSunDir.y, 0.22 ) * size.z;
          vSweep = vec2( dot( away, instanceMatrix[ 0 ].xz ), dot( away, instanceMatrix[ 2 ].xz ) );
          vHalf = size.xy * 0.5;
          vec2 reach = vHalf + 0.4;
          vAt = mix( min( - reach, vSweep - reach ), max( reach, vSweep + reach ), position.xz + 0.5 );
          transformed.xz = vAt;
        }`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform vec3 uSunDir;
        uniform float uNight;
        varying vec2 vAt;
        varying vec2 vHalf;
        varying vec2 vSweep;
        // how far outside the thing's outline at height t (0 the ground, 1 its top), which narrows upwards
        float outside( float t ) {
          vec2 q = abs( vAt - vSweep * t ) - vHalf * mix( vec2( 1.0 ), vec2( 0.84, 0.66 ), smoothstep( 0.45, 0.75, t ) );
          return length( max( q, 0.0 ) ) + min( max( q.x, q.y ), 0.0 );
        }`,
      )
      .replace(
        /gl_FragColor = vec4\( color, opacity \* \( 1\.0 - getShadowMask\(\) \) \);/,
        `float a = 0.0, b = 1.0;
        for ( int i = 0; i < 6; i ++ ) {
          float m1 = mix( a, b, 0.36 ), m2 = mix( a, b, 0.64 );
          if ( outside( m1 ) < outside( m2 ) ) b = m2; else a = m1;
        }
        float t = ( a + b ) * 0.5;
        float sunlit = ( 1.0 - smoothstep( - 0.03, 0.05 + 0.1 * t, outside( t ) ) ) * getShadowMask() * smoothstep( 0.04, 0.16, uSunDir.y ) * ( 1.0 - uNight );
        float under = 1.0 - smoothstep( - 0.25, 0.32, outside( 0.0 ) );
        gl_FragColor = vec4( color, max( sunlit * 0.62, under * 0.55 ) );`,
      );
  };
  m.customProgramCacheKey = () => "street-shadow";
  return m;
}
