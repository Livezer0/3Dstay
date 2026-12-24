"use client";

import { useFrame } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import * as THREE from "three";

/**
 * Mirror glass: a curtain wall in which you can see the towers across the street and the clouds, as in photos
 * of GT Tower International. The Blender script names its material facade_mirror* ("finish": "mirror" in the
 * style file). The surroundings are drawn once into a small cube picture from the middle of the building, and
 * again only when the light changes, so it costs nothing while the camera moves.
 */
const uniforms = {
  uMirrorMap: { value: null as THREE.CubeTexture | null },
  uMirrorAt: { value: new THREE.Vector3() },
  uMirrorOn: { value: 0 },
};

/** Pixels along each side of the cube picture. */
const SIZE = 512;
/** Nothing closer than this to the building's middle is mirrored: that is the building itself (m). */
const OWN = 38;

export const isMirror = (m: THREE.Material) => m.name.startsWith("facade_mirror");

/** Adds the reflections to the glass shader (glass.ts), whose glassMask and vCellPos it uses. */
export function mirrorNeighbours(shader: THREE.WebGLProgramParametersWithUniforms) {
  Object.assign(shader.uniforms, uniforms);
  shader.fragmentShader = shader.fragmentShader
    .replace(
      "#include <common>",
      `#include <common>
      uniform samplerCube uMirrorMap;
      uniform vec3 uMirrorAt;
      uniform float uMirrorOn;`,
    )
    .replace(
      "#include <opaque_fragment>",
      `if ( uMirrorOn > 0.5 ) {
        vec3 mirV = normalize( vCellPos - cameraPosition );
        vec3 mirN = inverseTransformDirection( normalize( vNormal ), viewMatrix ) * faceDirection;
        // no two panes hang quite straight: each one shows its piece of the picture a little shifted
        vec3 pane = floor( vCellPos / vec3( 1.5, 3.4, 1.5 ) );
        float far = smoothstep( 1500.0, 500.0, length( vViewPosition ) );
        mirN = normalize( mirN + ( vec3( cellHash( pane ), cellHash( pane + 17.0 ), cellHash( pane + 41.0 ) ) - 0.5 ) * 0.004 * far );
        vec3 mirR = reflect( mirV, mirN );
        // the towers it shows stand some 220 m away, not at infinity: follow the ray to that distance
        vec3 mirP = vCellPos - uMirrorAt;
        float mirB = dot( mirP, mirR );
        float mirT = - mirB + sqrt( max( mirB * mirB - dot( mirP, mirP ) + 48400.0, 0.0 ) );
        vec3 mirD = mirP + mirR * mirT;
        vec3 mirrored = textureCube( uMirrorMap, mirD ).rgb;
        // coated glass keeps a silvery sheen of open sky, also where a dark tower stands in it
        vec3 sheen = textureCube( uMirrorMap, normalize( mirR + vec3( 0.0, 1.3, 0.0 ) ), 5.0 ).rgb;
        sheen = mix( sheen, vec3( dot( sheen, vec3( 0.2126, 0.7152, 0.0722 ) ) ), 0.6 ) * 1.25;
        mirrored = mix( mirrored, sheen, 0.4 ) * vec3( 0.93, 1.0, 1.02 );
        float mirF = 0.62 + 0.38 * pow( 1.0 - clamp( dot( - mirV, mirN ), 0.0, 1.0 ), 3.0 );
        outgoingLight = mix( outgoingLight, mirrored + totalEmissiveRadiance, mirF * glassMask );
      }
      #include <opaque_fragment>`,
    );
}

/** Draws what stands around the district's mirror building, once now and again whenever `lightKey` changes. */
export function useNeighbourReflections(scene: THREE.Object3D, lightKey: number) {
  const wait = useRef(0);
  const picture = useRef<THREE.WebGLCubeRenderTarget | null>(null);
  useEffect(() => {
    wait.current = 3; // frames: the sky, the sun and the lit windows change first
  }, [scene, lightKey]);
  useEffect(
    () => () => {
      uniforms.uMirrorOn.value = 0;
      uniforms.uMirrorMap.value = null;
      picture.current?.dispose();
      picture.current = null;
    },
    [scene],
  );
  useFrame(({ gl, scene: world }) => {
    if (wait.current === 0 || --wait.current > 0) return;
    const glass: THREE.Mesh[] = [];
    scene.traverse((o) => {
      if (o instanceof THREE.Mesh && o.material instanceof THREE.Material && isMirror(o.material)) glass.push(o);
    });
    if (glass.length === 0) return;
    const box = new THREE.Box3();
    for (const mesh of glass) box.expandByObject(mesh);
    const at = box.getCenter(new THREE.Vector3());
    const target = new THREE.WebGLCubeRenderTarget(SIZE, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    const eye = new THREE.CubeCamera(OWN, 90000, target);
    eye.position.copy(at);
    for (const mesh of glass) mesh.visible = false;
    const shadows = gl.shadowMap.autoUpdate;
    gl.shadowMap.autoUpdate = false; // the shadows of the last frame are still right
    eye.update(gl, world);
    gl.shadowMap.autoUpdate = shadows;
    for (const mesh of glass) mesh.visible = true;
    picture.current?.dispose();
    picture.current = target;
    uniforms.uMirrorMap.value = target.texture;
    uniforms.uMirrorAt.value.copy(at);
    uniforms.uMirrorOn.value = 1;
  });
}
