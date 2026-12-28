"use client";

import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { atmosphere, SKY_UNIFORMS_GLSL } from "./atmosphere";

const VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}`;

/**
 * A tropical sky: deep blue overhead, pale haze at the horizon (the same colour as the fog, so the city
 * melts into it), a glow round the sun, and drifting fair-weather cumulus with bright tops and grey bases.
 * The clouds are marched through a thin slab in a few steps, so they have some body.
 */
const FRAG = /* glsl */ `
${SKY_UNIFORMS_GLSL}
uniform vec3 uCloudLit;
uniform vec3 uCloudShade;
uniform float uCloudCover;
uniform float uDisc;
varying vec3 vDir;
float cloudField( vec2 p ) {
  float big = texture2D( uNoise, p * 0.21 + 0.37 ).r;
  float base = texture2D( uNoise, p ).r;
  float fine = texture2D( uNoise, p * 3.7 + 0.13 ).g;
  float curls = texture2D( uNoise, p * 11.3 + 0.71 ).g;
  return base * 0.62 + big * 0.38 + ( fine - 0.5 ) * 0.2 + ( curls - 0.5 ) * 0.055;
}
void main() {
  vec3 d = normalize( vDir );
  vec3 col = skyGradient( d );
  float c = dot( d, uSunDir );
  col += uSunCol * smoothstep( 0.99985, 0.99994, c ) * 6.0 * ( 1.0 - uNight * 0.75 ) * uDisc; // the sun, or the moon
  if ( d.y > 0.012 ) {
    vec2 p = d.xz / ( d.y + 0.06 ) * 0.085 + uTime * vec2( 0.00035, 0.00012 );
    vec2 toSun = uSunDir.xz * 0.012;
    float trans = 1.0;
    vec3 sum = vec3( 0.0 );
    // each pixel starts its walk through the cloud at another height, so that the steps do not show as lines
    float start = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
    for ( int i = 0; i < 10; i ++ ) {
      float h = ( float( i ) + start ) / 10.0; // 0 at the flat base, 1 at the top
      vec2 q = p * ( 1.0 + h * 0.06 );
      float n = cloudField( q );
      float cut = 1.0 - uCloudCover + h * h * 0.2 + 0.04 * ( 1.0 - h );
      float dens = smoothstep( cut, cut + 0.15, n );
      if ( dens > 0.001 ) {
        float lit = clamp( 0.12 + h * 0.85 + ( n - cloudField( q + toSun ) ) * 3.0, 0.0, 1.0 );
        vec3 cc = mix( uCloudShade, uCloudLit, lit );
        cc += uGlow * pow( max( c, 0.0 ), 10.0 ) * 0.35; // bright rims towards the sun
        float a = dens * 0.32;
        sum += trans * a * cc;
        trans *= 1.0 - a;
      }
    }
    float fade = smoothstep( 0.012, 0.16, d.y ) ; // far clouds sink into the haze
    col = mix( col, col * trans + sum, fade );
  }
  gl_FragColor = vec4( col, 1.0 );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export default function SkyDome({ radius, follow = true }: { radius: number; follow?: boolean }) {
  const ref = useRef<THREE.Mesh>(null);
  const material = useMemo(
    () => new THREE.ShaderMaterial({ uniforms: { ...atmosphere }, vertexShader: VERT, fragmentShader: FRAG, side: THREE.BackSide, depthWrite: false, fog: false }),
    [],
  );
  useEffect(() => () => material.dispose(), [material]);
  useFrame(({ camera }) => {
    if (follow) ref.current?.position.copy(camera.position);
  });
  return (
    <mesh ref={ref} material={material} frustumCulled={false} renderOrder={-10} raycast={() => null}>
      <sphereGeometry args={[radius, 48, 32]} />
    </mesh>
  );
}
