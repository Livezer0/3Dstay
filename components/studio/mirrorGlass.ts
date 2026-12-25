"use client";

import { useFrame } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import * as THREE from "three";

/**
 * Glass in which you can see the towers across the street, the clouds and the sunset, as in photos of Ayala
 * Avenue. What stands around one building is drawn once into a small cube picture, and again only when the
 * light changes, so it costs next to nothing while the camera moves. All glass of the district shows that
 * picture; it is exact only for its own building: the one with mirror glass (the Blender script names its
 * material facade_mirror*, "finish": "mirror" in the style file), else the tallest.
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

/** Where the picture is taken from, in the model's own metres; nothing within `reach` of it shows. */
export interface Spot {
  x: number;
  y: number;
  z: number;
  reach: number;
}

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
      uniform float uMirrorOn;
      uniform float uMirror;`,
    )
    .replace(
      "#include <opaque_fragment>",
      `if ( uMirrorOn > 0.5 ) {
        vec3 mirV = normalize( vCellPos - cameraPosition );
        vec3 mirN = inverseTransformDirection( normalize( vNormal ), viewMatrix ) * faceDirection;
        // no two panes hang quite straight: each one shows its piece of the picture a little shifted
        vec3 pane = vec3( floor( roomAt * vec2( 2.0, 1.0 ) ), room.z );
        float far = smoothstep( 1500.0, 500.0, length( vViewPosition ) );
        mirN = normalize( mirN + ( vec3( cellHash( pane ), cellHash( pane + 17.0 ), cellHash( pane + 41.0 ) ) - 0.5 ) * 0.004 * far );
        vec3 mirR = reflect( mirV, mirN );
        // the towers it shows stand some 220 m away, not at infinity: follow the ray to that distance
        vec3 mirP = vCellPos - uMirrorAt;
        mirP *= min( 1.0, 130.0 / length( mirP ) );
        float mirB = dot( mirP, mirR );
        float mirT = - mirB + sqrt( max( mirB * mirB - dot( mirP, mirP ) + 48400.0, 0.0 ) );
        vec3 mirD = mirP + mirR * mirT;
        // the picture is taken high up. The lowest floors would really show the other side of the street, not
        // roofs seen from above: they get it soft, and never look down into it
        float low = 1.0 - smoothstep( 5.0, 24.0, vUp );
        mirD.y = mix( mirD.y, max( mirD.y, length( mirD.xz ) * 0.05 ), low );
        vec3 mirrored = textureCube( uMirrorMap, mirD, low * 3.4 ).rgb;
        // coated glass keeps a silvery sheen of open sky, also where a dark tower stands in it
        vec3 sheen = textureCube( uMirrorMap, normalize( mirR + vec3( 0.0, 1.3, 0.0 ) ), 5.0 ).rgb;
        sheen = mix( sheen, vec3( dot( sheen, vec3( 0.2126, 0.7152, 0.0722 ) ) ), 0.6 ) * 1.25;
        mirrored = mix( mirrored, sheen, mix( 0.24, 0.1, uNight ) ) * vec3( 0.93, 1.0, 1.02 );
        // coated glass greys the colours a little, and no two panes are quite as bright
        mirrored = mix( mirrored, vec3( dot( mirrored, vec3( 0.2126, 0.7152, 0.0722 ) ) ), 0.35 ) * mix( 0.86, 0.6, uNight );
        mirrored *= 1.0 + ( cellHash( pane + 7.0 ) - 0.5 ) * 0.22 * far;
        // dark body-tinted glass (teal, bronze, black office blocks) swallows most of the day; only the one
        // coated tower per district (uMirror 1) is a true mirror
        vec3 body = diffuseColor.rgb / max( 0.02, max( diffuseColor.r, max( diffuseColor.g, diffuseColor.b ) ) );
        float tint = ( 1.0 - smoothstep( 0.02, 0.12, glassLum ) ) * ( 1.0 - step( 0.95, uMirror ) );
        mirrored *= mix( vec3( 1.0 ), 0.5 * mix( vec3( 1.0 ), body, 0.6 ), tint * ( 1.0 - 0.6 * uNight ) );
        float mirF = 0.62 + 0.38 * pow( 1.0 - clamp( dot( - mirV, mirN ), 0.0, 1.0 ), 3.0 );
        mirF *= mix( 1.0, 0.6, shop ); // plain shop windows: one sees inside
        outgoingLight = mix( outgoingLight, mirrored + totalEmissiveRadiance, mirF * glassMask * uMirror );
      }
      #include <opaque_fragment>`,
    );
}

/** Draws what stands around the district's mirror building (or `spot`), once now and again whenever `lightKey` changes. */
export function useNeighbourReflections(scene: THREE.Object3D, lightKey: number, spot: Spot | null) {
  const wait = useRef(0);
  const picture = useRef<THREE.WebGLCubeRenderTarget | null>(null);
  useEffect(() => {
    wait.current = 3; // frames: the sky, the sun and the lit windows change first
  }, [scene, lightKey, spot]);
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
    const at = new THREE.Vector3();
    if (glass.length > 0) {
      const box = new THREE.Box3();
      for (const mesh of glass) box.expandByObject(mesh);
      box.getCenter(at);
    } else if (spot) scene.localToWorld(at.set(spot.x, spot.y, spot.z));
    else return;
    const target = new THREE.WebGLCubeRenderTarget(SIZE, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    const eye = new THREE.CubeCamera(glass.length > 0 || !spot ? OWN : spot.reach, 90000, target);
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
